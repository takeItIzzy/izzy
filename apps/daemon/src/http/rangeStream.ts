import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Context } from 'hono';
import { AppError } from './errors';

interface ByteRange {
  readonly start: number;
  readonly end: number;
}

function parseRangeHeader(header: string, size: number): ByteRange | 'invalid' {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return 'invalid';

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';
  if (size <= 0) return 'invalid';

  if (!rawStart && rawEnd) {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }

  const start = Number.parseInt(rawStart!, 10);
  const end = rawEnd ? Number.parseInt(rawEnd, 10) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
    return 'invalid';
  }
  return { start, end: Math.min(end, size - 1) };
}

export interface ServeFileRangeOptions {
  readonly filePath: string;
  readonly mimeType: string;
  readonly cacheControl?: string;
  readonly extraHeaders?: Readonly<Record<string, string>>;
}

export async function serveFileWithRangeRequest(
  req: Request,
  opts: ServeFileRangeOptions,
): Promise<Response> {
  let stat;
  try {
    stat = await fsp.stat(opts.filePath);
  } catch {
    throw new AppError(404, 'NOT_FOUND', 'File asset not found on disk');
  }
  if (!stat.isFile()) {
    throw new AppError(404, 'NOT_FOUND', 'Asset path is not a regular file');
  }

  const size = stat.size;
  const isHead = req.method.toUpperCase() === 'HEAD';
  const baseHeaders: Record<string, string> = {
    'Content-Type': opts.mimeType,
    'Accept-Ranges': 'bytes',
    ...(opts.cacheControl ? { 'Cache-Control': opts.cacheControl } : {}),
    ...(opts.extraHeaders ?? {}),
  };

  const rangeHeader = req.headers.get('range');
  if (rangeHeader) {
    const parsed = parseRangeHeader(rangeHeader, size);
    if (parsed === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes */${size}`,
        },
      });
    }

    const length = parsed.end - parsed.start + 1;
    const headers: Record<string, string> = {
      ...baseHeaders,
      'Content-Range': `bytes ${parsed.start}-${parsed.end}/${size}`,
      'Content-Length': String(length),
    };
    if (isHead) {
      return new Response(null, { status: 206, headers });
    }

    const stream = Readable.toWeb(
      fs.createReadStream(opts.filePath, { start: parsed.start, end: parsed.end }),
    ) as unknown as ConstructorParameters<typeof Response>[0];

    return new Response(stream, { status: 206, headers });
  }

  if (isHead) {
    return new Response(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(size),
      },
    });
  }

  if (size === 0) {
    return new Response(new Uint8Array(0), {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': '0',
      },
    });
  }

  const stream = Readable.toWeb(
    fs.createReadStream(opts.filePath),
  ) as unknown as ConstructorParameters<typeof Response>[0];
  return new Response(stream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(size),
    },
  });
}

export async function serveFileWithRange(
  c: Context,
  opts: ServeFileRangeOptions,
): Promise<Response> {
  return serveFileWithRangeRequest(c.req.raw, opts);
}
