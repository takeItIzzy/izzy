import { describe, expect, it } from 'vitest';
import { DaemonClient } from '../daemonClient';

describe('DaemonClient.resolveAssetUrl', () => {
  it('appends thumbnail width cleanly alongside token for /api/ paths only', () => {
    const client = new DaemonClient();
    client.setConnection({ baseUrl: 'https://izzy.example/', token: 'abc 123' });

    expect(client.resolveAssetUrl('/api/artifacts/a1/versions/v1/raw', { thumbWidth: 480 })).toBe(
      'https://izzy.example/api/artifacts/a1/versions/v1/raw?w=480&token=abc%20123',
    );

    expect(client.resolveAssetUrl('/api/attachments/att1/raw?foo=1', { thumbWidth: 240 })).toBe(
      'https://izzy.example/api/attachments/att1/raw?foo=1&w=240&token=abc%20123',
    );

    expect(client.resolveAssetUrl('https://cdn.example/photo.png', { thumbWidth: 480 })).toBe(
      'https://cdn.example/photo.png',
    );
    expect(client.resolveAssetUrl('data:image/png;base64,AAA', { thumbWidth: 480 })).toBe(
      'data:image/png;base64,AAA',
    );
    expect(client.resolveAssetUrl('/static/logo.png', { thumbWidth: 480 })).toBe(
      'https://izzy.example/static/logo.png',
    );
  });
});
