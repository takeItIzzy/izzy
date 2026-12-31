import path from 'node:path';
import type { HostMediaToolchain } from './mediaCapabilities';

export const LIGHTWEIGHT_MAX_HEIGHT = 720;
export const LIGHTWEIGHT_MAX_BITRATE = 2_000_000;
export const ULTRA_LOW_BITRATE_MAX = 400_000;
export const PREVIEW_GOP_FRAMES = 60;

const DEFAULT_VT_BITRATE_KBPS = 1800;
const DEFAULT_VT_MAXRATE_KBPS = 2400;
const DEFAULT_VT_BUFSIZE_KBPS = 3600;
const MIN_VT_BITRATE_KBPS = 250;
const DEFAULT_X264_MAXRATE_KBPS = 2000;
const MIN_X264_MAXRATE_KBPS = 400;

export interface RawVideoProbe {
  readonly durationSec: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly videoCodec: string | null;
  readonly bitRate: number | null;
  readonly fastStart: boolean;
}

export type PreviewStrategy = 'passthrough' | 'remux' | 'ffmpeg_transcode' | 'avconvert' | 'none';

interface FfprobeStream {
  readonly codec_type?: string;
  readonly codec_name?: string;
  readonly width?: number;
  readonly height?: number;
  readonly duration?: string;
  readonly bit_rate?: string;
  readonly tags?: { readonly rotate?: string };
  readonly side_data_list?: ReadonlyArray<{ readonly rotation?: number }>;
}

interface FfprobePayload {
  readonly format?: { readonly duration?: string; readonly bit_rate?: string };
  readonly streams?: readonly FfprobeStream[];
}

export function normalizeBaseMime(mimeType: string): string {
  return mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

export function isVideoMimeType(mimeType: string): boolean {
  return normalizeBaseMime(mimeType).startsWith('video/');
}

export function isMp4MimeOrExt(mimeType: string, filePath: string): boolean {
  const base = normalizeBaseMime(mimeType);
  return base === 'video/mp4' || path.extname(filePath).toLowerCase() === '.mp4';
}

export function isQuicktimeOrMp4(mimeType: string, filePath: string): boolean {
  const base = normalizeBaseMime(mimeType);
  const ext = path.extname(filePath).toLowerCase();
  return base === 'video/mp4' || base === 'video/quicktime' || ext === '.mp4' || ext === '.mov';
}

function parseFiniteNonNeg(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null) return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function parsePositiveInt(raw: number | undefined): number | null {
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.round(raw);
}

function extractRotationDeg(stream: FfprobeStream): number {
  const tagRot = stream.tags?.rotate ? Number(stream.tags.rotate) : NaN;
  if (Number.isFinite(tagRot)) return Math.abs(tagRot);
  for (const data of stream.side_data_list ?? []) {
    if (typeof data.rotation === 'number' && Number.isFinite(data.rotation)) {
      return Math.abs(data.rotation);
    }
  }
  return 0;
}

export function parseFfprobeOutput(stdout: string, sizeBytes: number): Omit<RawVideoProbe, 'fastStart'> {
  let payload: FfprobePayload;
  try {
    payload = JSON.parse(stdout) as FfprobePayload;
  } catch {
    return { durationSec: null, width: null, height: null, videoCodec: null, bitRate: null };
  }
  const videoStream = payload.streams?.find((s) => s.codec_type === 'video');
  const durationSec =
    parseFiniteNonNeg(videoStream?.duration) ?? parseFiniteNonNeg(payload.format?.duration);
  let width = parsePositiveInt(videoStream?.width);
  let height = parsePositiveInt(videoStream?.height);
  if (videoStream && width && height && extractRotationDeg(videoStream) % 180 === 90) {
    [width, height] = [height, width];
  }
  const videoCodec = videoStream?.codec_name?.trim().toLowerCase() || null;
  const rawBitRate =
    parseFiniteNonNeg(videoStream?.bit_rate) ?? parseFiniteNonNeg(payload.format?.bit_rate);
  const bitRate =
    rawBitRate !== null && rawBitRate > 0
      ? rawBitRate
      : durationSec !== null && durationSec > 0
        ? (sizeBytes * 8) / durationSec
        : null;
  return { durationSec, width, height, videoCodec, bitRate };
}

function isLightweightH264Mp4(isMp4: boolean, probe: RawVideoProbe): boolean {
  if (!isMp4 || probe.videoCodec !== 'h264' || probe.bitRate === null) {
    return false;
  }
  if (probe.bitRate <= ULTRA_LOW_BITRATE_MAX) {
    return true;
  }
  return (
    probe.height !== null &&
    probe.height <= LIGHTWEIGHT_MAX_HEIGHT &&
    probe.bitRate <= LIGHTWEIGHT_MAX_BITRATE
  );
}

export function choosePreviewStrategy(
  isMp4: boolean,
  isMp4OrMov: boolean,
  probe: RawVideoProbe,
  toolchain: HostMediaToolchain,
): PreviewStrategy {
  if (isLightweightH264Mp4(isMp4, probe)) {
    if (probe.fastStart) return 'passthrough';
    if (toolchain.ffmpegPath) return 'remux';
  }
  if (toolchain.ffmpegPath && toolchain.videoEncoder) {
    return 'ffmpeg_transcode';
  }
  if (toolchain.avconvertPath && isMp4OrMov) {
    return 'avconvert';
  }
  return 'none';
}

export function buildTranscodeArgs(
  inputPath: string,
  outputPath: string,
  encoder: NonNullable<HostMediaToolchain['videoEncoder']>,
  sourceBitRate?: number | null,
): string[] {
  const hasSourceBitRate =
    sourceBitRate != null && Number.isFinite(sourceBitRate) && sourceBitRate > 0;
  let videoArgs: string[];
  if (encoder === 'h264_videotoolbox') {
    const targetKbps = hasSourceBitRate
      ? Math.max(
          MIN_VT_BITRATE_KBPS,
          Math.min(DEFAULT_VT_BITRATE_KBPS, Math.round((sourceBitRate / 1000) * 0.7)),
        )
      : DEFAULT_VT_BITRATE_KBPS;
    const maxRateKbps = hasSourceBitRate
      ? Math.min(
          DEFAULT_VT_MAXRATE_KBPS,
          Math.max(targetKbps + 100, Math.round(targetKbps * 1.35)),
        )
      : DEFAULT_VT_MAXRATE_KBPS;
    const bufSizeKbps = hasSourceBitRate
      ? Math.min(DEFAULT_VT_BUFSIZE_KBPS, maxRateKbps * 2)
      : DEFAULT_VT_BUFSIZE_KBPS;
    videoArgs = [
      '-c:v',
      'h264_videotoolbox',
      '-b:v',
      `${targetKbps}k`,
      '-maxrate',
      `${maxRateKbps}k`,
      '-bufsize',
      `${bufSizeKbps}k`,
      '-g',
      String(PREVIEW_GOP_FRAMES),
    ];
  } else {
    const maxRateKbps = hasSourceBitRate
      ? Math.max(
          MIN_X264_MAXRATE_KBPS,
          Math.min(DEFAULT_X264_MAXRATE_KBPS, Math.round((sourceBitRate / 1000) * 0.85)),
        )
      : DEFAULT_X264_MAXRATE_KBPS;
    const bufSizeKbps = maxRateKbps * 2;
    videoArgs = [
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-maxrate',
      `${maxRateKbps}k`,
      '-bufsize',
      `${bufSizeKbps}k`,
      '-g',
      String(PREVIEW_GOP_FRAMES),
    ];
  }
  return [
    '-y',
    '-i',
    inputPath,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    "scale=-2:'trunc(min(720,ih)/2)*2'",
    '-pix_fmt',
    'yuv420p',
    ...videoArgs,
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    outputPath,
  ];
}
