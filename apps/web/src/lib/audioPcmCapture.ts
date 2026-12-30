export type SpeechCaptureAvailability = 'ready' | 'insecure_context' | 'unsupported';

export interface VoiceLevelSample {
  readonly level: number;
  readonly bars: readonly [number, number, number, number, number];
}

export function getSpeechCaptureAvailability(): SpeechCaptureAvailability {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'unsupported';
  }
  if (window.isSecureContext === false) {
    return 'insecure_context';
  }
  const hasMedia = typeof navigator.mediaDevices?.getUserMedia === 'function';
  const hasAudioCtx =
    typeof window.AudioContext === 'function' ||
    typeof (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext === 'function';
  if (!hasMedia || !hasAudioCtx) {
    return 'unsupported';
  }
  return 'ready';
}

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 2_560; // 160ms @ 16kHz

const PCM_WORKLET_SOURCE = `
class Pcm16ResamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._targetRate = 16000;
    this._chunkSize = 2560;
    this._ratio = sampleRate / this._targetRate;
    this._pos = 0;
    this._prev = 0;
    this._hasPrev = false;
    this._out = new Int16Array(this._chunkSize);
    this._outLen = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const ch = input[0];
    const len = ch.length;
    if (len === 0) return true;

    let pos = this._pos;
    while (pos < len) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      let sample;
      if (idx < 0) {
        const s0 = this._hasPrev ? this._prev : ch[0];
        const s1 = ch[0];
        sample = s0 + (s1 - s0) * (1 + frac);
      } else {
        const s0 = ch[idx];
        const s1 = idx + 1 < len ? ch[idx + 1] : s0;
        sample = s0 + (s1 - s0) * frac;
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      this._out[this._outLen++] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      if (this._outLen >= this._chunkSize) {
        const payload = this._out.slice(0, this._chunkSize).buffer;
        this.port.postMessage(payload, [payload]);
        this._outLen = 0;
      }
      pos += this._ratio;
    }

    this._pos = pos - len;
    this._prev = ch[len - 1];
    this._hasPrev = true;
    return true;
  }
}
registerProcessor('izzy-pcm16-resampler', Pcm16ResamplerProcessor);
`;

function downsampleChunkToPcm16(
  input: Float32Array,
  inputRate: number,
  targetRate: number,
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  const ratio = inputRate / targetRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[idx + 1] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
  }
  return out;
}

const BAND_RANGES: readonly (readonly [number, number])[] = [
  [1, 3],
  [2, 5],
  [4, 8],
  [6, 12],
  [9, 16],
];

export class AudioPcmCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processorNode: AudioNode | null = null;
  private muteGain: GainNode | null = null;
  private workletUrl: string | null = null;
  private rafId: number | null = null;
  private smoothedLevel = 0;
  private smoothedBars: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private stopped = false;

  async start(opts: {
    readonly onPcmChunk: (buffer: ArrayBuffer) => void;
    readonly onLevels?: (sample: VoiceLevelSample) => void;
  }): Promise<void> {
    this.stopped = false;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    if (this.stopped) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    this.stream = stream;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (this.stopped) {
      this.stop();
      return;
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.72;
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;

    this.source = source;
    this.analyser = analyser;
    this.muteGain = muteGain;
    source.connect(analyser);

    let usedWorklet = false;
    if (typeof AudioWorkletNode === 'function' && ctx.audioWorklet) {
      try {
        const blob = new Blob([PCM_WORKLET_SOURCE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        this.workletUrl = url;
        await ctx.audioWorklet.addModule(url);
        if (this.stopped) {
          this.stop();
          return;
        }
        const node = new AudioWorkletNode(ctx, 'izzy-pcm16-resampler', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        node.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
          if (!this.stopped && ev.data instanceof ArrayBuffer) {
            opts.onPcmChunk(ev.data);
          }
        };
        source.connect(node);
        node.connect(muteGain);
        muteGain.connect(ctx.destination);
        this.processorNode = node;
        usedWorklet = true;
      } catch {
        if (this.workletUrl) {
          URL.revokeObjectURL(this.workletUrl);
          this.workletUrl = null;
        }
      }
    }

    if (!usedWorklet) {
      const scriptNode = ctx.createScriptProcessor(4096, 1, 1);
      let carry = new Int16Array(0);
      scriptNode.onaudioprocess = (ev) => {
        if (this.stopped) return;
        const ch = ev.inputBuffer.getChannelData(0);
        const pcm = downsampleChunkToPcm16(ch, ctx.sampleRate, TARGET_SAMPLE_RATE);
        const combined = new Int16Array(carry.length + pcm.length);
        combined.set(carry, 0);
        combined.set(pcm, carry.length);
        let offset = 0;
        while (offset + CHUNK_SAMPLES <= combined.length) {
          const slice = combined.slice(offset, offset + CHUNK_SAMPLES);
          opts.onPcmChunk(slice.buffer);
          offset += CHUNK_SAMPLES;
        }
        carry = combined.slice(offset);
      };
      source.connect(scriptNode);
      scriptNode.connect(muteGain);
      muteGain.connect(ctx.destination);
      this.processorNode = scriptNode;
    }

    if (opts.onLevels) {
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (this.stopped || !this.analyser) return;
        this.analyser.getByteFrequencyData(bins);
        let sum = 0;
        const nextBars: [number, number, number, number, number] = [0, 0, 0, 0, 0];
        for (let i = 0; i < BAND_RANGES.length; i++) {
          const [start, end] = BAND_RANGES[i]!;
          let bandSum = 0;
          let bandCount = 0;
          for (let b = start; b <= end && b < bins.length; b++) {
            bandSum += bins[b] ?? 0;
            bandCount += 1;
          }
          const raw = bandCount > 0 ? bandSum / (bandCount * 255) : 0;
          // Boost vocal mid-energy slightly for crisp responsiveness without clipping
          const shaped = Math.min(1, Math.pow(raw * 1.45, 0.85));
          const prev = this.smoothedBars[i] ?? 0;
          const next = shaped > prev ? prev + (shaped - prev) * 0.45 : prev + (shaped - prev) * 0.2;
          this.smoothedBars[i] = next < 0.01 ? 0 : next;
          nextBars[i] = this.smoothedBars[i]!;
          sum += nextBars[i]!;
        }
        const rawLevel = Math.min(1, sum / 5);
        this.smoothedLevel =
          rawLevel > this.smoothedLevel
            ? this.smoothedLevel + (rawLevel - this.smoothedLevel) * 0.42
            : this.smoothedLevel + (rawLevel - this.smoothedLevel) * 0.18;
        if (this.smoothedLevel < 0.01) this.smoothedLevel = 0;
        opts.onLevels?.({
          level: this.smoothedLevel,
          bars: [nextBars[0], nextBars[1], nextBars[2], nextBars[3], nextBars[4]],
        });
        this.rafId = window.requestAnimationFrame(tick);
      };
      this.rafId = window.requestAnimationFrame(tick);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      if ('port' in this.processorNode) {
        (this.processorNode as AudioWorkletNode).port.onmessage = null;
      }
      if ('onaudioprocess' in this.processorNode) {
        (this.processorNode as ScriptProcessorNode).onaudioprocess = null;
      }
      this.processorNode = null;
    }
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // Ignore
      }
      this.source = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore
      }
      this.analyser = null;
    }
    if (this.muteGain) {
      try {
        this.muteGain.disconnect();
      } catch {
        // Ignore
      }
      this.muteGain = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }
}
