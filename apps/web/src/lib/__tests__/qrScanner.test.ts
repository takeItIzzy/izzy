import { describe, expect, it } from 'vitest';
import { computeCenterSquareCrop, extractPairingCode } from '../qrScanner';

describe('extractPairingCode', () => {
  it('extracts a 6-digit code from full HTTPS and relative pairing URLs', () => {
    expect(extractPairingCode('https://macbook.tailnet.ts.net/pair?code=482916')).toBe('482916');
    expect(extractPairingCode('/pair?code=007321&from=qr')).toBe('007321');
    expect(extractPairingCode('https://macbook.tailnet.ts.net/?code=482-916')).toBe('482916');
  });

  it('extracts plain, spaced, and dashed 6-digit codes', () => {
    expect(extractPairingCode('482916')).toBe('482916');
    expect(extractPairingCode('482 916')).toBe('482916');
    expect(extractPairingCode(' 482-916 ')).toBe('482916');
  });

  it('rejects invalid or non-6-digit payloads', () => {
    expect(extractPairingCode('')).toBeNull();
    expect(extractPairingCode('12345')).toBeNull();
    expect(extractPairingCode('1234567')).toBeNull();
    expect(extractPairingCode('https://example.com/pair?code=abc123')).toBeNull();
    expect(extractPairingCode('hello world')).toBeNull();
  });
});

describe('computeCenterSquareCrop', () => {
  it('crops portrait frames to a centered square capped at 640px', () => {
    expect(computeCenterSquareCrop(1080, 1920)).toEqual({
      sx: 0,
      sy: 420,
      side: 1080,
      target: 640,
    });
  });

  it('crops landscape frames to a centered square capped at 640px', () => {
    expect(computeCenterSquareCrop(1920, 1080)).toEqual({
      sx: 420,
      sy: 0,
      side: 1080,
      target: 640,
    });
  });

  it('keeps native resolution for small frames below maxEdge', () => {
    expect(computeCenterSquareCrop(320, 240)).toEqual({
      sx: 40,
      sy: 0,
      side: 240,
      target: 240,
    });
  });
});
