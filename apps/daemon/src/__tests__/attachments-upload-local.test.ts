import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  CreatePairingSessionResponse,
  UploadAttachmentResponse,
  UploadAttachmentsResponse,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { MAX_ATTACHMENT_BYTES, writeWebStreamToTempFile } from '../attachments/attachmentService';
import { loadDaemonConfig } from '../config';

describe('Streaming attachment uploads and local FICLONE ingest', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('streams uploads with UTF-8 names, rejects oversized Content-Length and mid-stream overflow without temp files', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-att-stream-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-att-stream';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
    );
    cleanups.push(() => container.close());

    const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    const archivePayload = Buffer.from('PK\x03\x04fake-zip-archive-bytes');

    const streamRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/upload`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/zip',
          'x-attachment-name': encodeURIComponent('归档.zip'),
          'content-length': String(archivePayload.byteLength),
        },
        body: archivePayload,
      },
    );
    expect(streamRes.status).toBe(201);
    const streamBody = (await streamRes.json()) as UploadAttachmentResponse;
    expect(streamBody.attachment.name).toBe('归档.zip');
    expect(streamBody.attachment.kind).toBe('file');
    expect(streamBody.attachment.sizeBytes).toBe(archivePayload.byteLength);
    expect(await fs.readFile(streamBody.attachment.localPath)).toEqual(archivePayload);

    const tooLargeHeaderRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/upload`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/zip',
          'x-attachment-name': 'huge.zip',
          'content-length': String(MAX_ATTACHMENT_BYTES + 1),
        },
        body: 'x',
      },
    );
    expect(tooLargeHeaderRes.status).toBe(400);

    // Mid-stream overflow cleans up the temp file immediately
    const overflowTmp = path.join(tmp, '.tmp-overflow');
    const overflowStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(40));
        controller.enqueue(new Uint8Array(40));
        controller.close();
      },
    });
    await expect(
      writeWebStreamToTempFile(overflowStream, overflowTmp, 50, 'overflow.bin'),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    await expect(fs.stat(overflowTmp)).rejects.toThrow();
  });

  it('ingests local files via FICLONE independently of source deletion and guards against mobile cookies', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-att-local-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-att-local';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
    );
    cleanups.push(() => container.close());

    const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    const srcFile = path.join(tmp, 'source-archive.zip');
    const payload = Buffer.from('PK\x03\x04local-cow-payload');
    await fs.writeFile(srcFile, payload);

    const localRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/local`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          files: [{ path: srcFile, name: '归档.zip', mimeType: 'application/zip' }],
        }),
      },
    );
    expect(localRes.status).toBe(201);
    const localBody = (await localRes.json()) as UploadAttachmentsResponse;
    expect(localBody.attachments).toHaveLength(1);
    expect(localBody.attachments[0]?.name).toBe('归档.zip');

    // Deleting source file must leave the archived copy intact
    await fs.unlink(srcFile);
    expect(await fs.readFile(localBody.attachments[0]!.localPath)).toEqual(payload);

    // Reject directory paths
    const dirRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/local`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ files: [{ path: tmp }] }),
      },
    );
    expect(dirRes.status).toBe(400);

    // Reject paired mobile device cookie with 403 FORBIDDEN
    const pairStartRes = await container.app.request('/api/mobile/pair/start', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    const { pairing } = (await pairStartRes.json()) as CreatePairingSessionResponse;
    const exchangeRes = await container.app.request('/api/mobile/pair/exchange', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairing.code }),
    });
    const cookiePair = exchangeRes.headers.get('set-cookie')!.split(';')[0]!;
    const mobileLocalRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/local`,
      {
        method: 'POST',
        headers: {
          cookie: cookiePair,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ files: [{ path: localBody.attachments[0]!.localPath }] }),
      },
    );
    expect(mobileLocalRes.status).toBe(403);
  });

  it('corrects mislabeled image mimeType and stored extension across multipart, stream, and local ingest', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-att-sniff-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-att-sniff';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
    );
    cleanups.push(() => container.close());

    const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const webpBytes = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'binary');
    const gifTextBytes = Buffer.from('GIF89a header notes');

    // Multipart upload: fake.png (JPEG), fake.jpg (PNG), extensionless (WebP), notes.txt (text starting with GIF89a)
    const form = new FormData();
    form.append('files', new File([jpegBytes], 'fake.png', { type: 'image/png' }));
    form.append('files', new File([pngBytes], 'fake.jpg', { type: 'image/jpeg' }));
    form.append('files', new File([webpBytes], 'pasted', { type: 'application/octet-stream' }));
    form.append('files', new File([gifTextBytes], 'notes.txt', { type: 'text/plain' }));

    const multipartRes = await container.app.request(`/api/workspaces/${workspace.id}/attachments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    expect(multipartRes.status).toBe(201);
    const multipartBody = (await multipartRes.json()) as UploadAttachmentsResponse;
    expect(multipartBody.attachments[0]).toMatchObject({
      name: 'fake.png',
      kind: 'image',
      mimeType: 'image/jpeg',
    });
    expect(multipartBody.attachments[0]?.localPath.endsWith('.jpg')).toBe(true);
    expect(multipartBody.attachments[1]).toMatchObject({
      name: 'fake.jpg',
      kind: 'image',
      mimeType: 'image/png',
    });
    expect(multipartBody.attachments[1]?.localPath.endsWith('.png')).toBe(true);
    expect(multipartBody.attachments[2]).toMatchObject({
      name: 'pasted',
      kind: 'image',
      mimeType: 'image/webp',
    });
    expect(multipartBody.attachments[2]?.localPath.endsWith('.webp')).toBe(true);
    expect(multipartBody.attachments[3]).toMatchObject({
      name: 'notes.txt',
      kind: 'file',
      mimeType: 'text/plain',
    });
    expect(multipartBody.attachments[3]?.localPath.endsWith('.txt')).toBe(true);

    // Streaming upload
    const streamRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/upload`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'image/png',
          'x-attachment-name': 'fake.png',
          'content-length': String(jpegBytes.byteLength),
        },
        body: jpegBytes,
      },
    );
    expect(streamRes.status).toBe(201);
    const streamAtt = ((await streamRes.json()) as UploadAttachmentResponse).attachment;
    expect(streamAtt).toMatchObject({
      name: 'fake.png',
      kind: 'image',
      mimeType: 'image/jpeg',
    });
    expect(streamAtt.localPath.endsWith('.jpg')).toBe(true);

    const streamWebpRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/upload`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/octet-stream',
          'x-attachment-name': 'pasted',
          'content-length': String(webpBytes.byteLength),
        },
        body: webpBytes,
      },
    );
    expect(streamWebpRes.status).toBe(201);
    const streamWebpAtt = ((await streamWebpRes.json()) as UploadAttachmentResponse).attachment;
    expect(streamWebpAtt).toMatchObject({
      name: 'pasted',
      kind: 'image',
      mimeType: 'image/webp',
    });
    expect(streamWebpAtt.localPath.endsWith('.webp')).toBe(true);

    // Local FICLONE ingest
    const localJpegSrc = path.join(tmp, 'fake.png');
    const localPngSrc = path.join(tmp, 'fake.jpg');
    const localWebpSrc = path.join(tmp, 'pasted');
    const localTextSrc = path.join(tmp, 'notes.txt');
    await Promise.all([
      fs.writeFile(localJpegSrc, jpegBytes),
      fs.writeFile(localPngSrc, pngBytes),
      fs.writeFile(localWebpSrc, webpBytes),
      fs.writeFile(localTextSrc, gifTextBytes),
    ]);

    const localRes = await container.app.request(
      `/api/workspaces/${workspace.id}/attachments/local`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          files: [
            { path: localJpegSrc, name: 'fake.png', mimeType: 'image/png' },
            { path: localPngSrc, name: 'fake.jpg', mimeType: 'image/jpeg' },
            { path: localWebpSrc, name: 'pasted', mimeType: 'application/octet-stream' },
            { path: localTextSrc, name: 'notes.txt', mimeType: 'text/plain' },
          ],
        }),
      },
    );
    expect(localRes.status).toBe(201);
    const localBody = (await localRes.json()) as UploadAttachmentsResponse;
    expect(localBody.attachments[0]).toMatchObject({
      name: 'fake.png',
      kind: 'image',
      mimeType: 'image/jpeg',
    });
    expect(localBody.attachments[0]?.localPath.endsWith('.jpg')).toBe(true);
    expect(localBody.attachments[1]).toMatchObject({
      name: 'fake.jpg',
      kind: 'image',
      mimeType: 'image/png',
    });
    expect(localBody.attachments[1]?.localPath.endsWith('.png')).toBe(true);
    expect(localBody.attachments[2]).toMatchObject({
      name: 'pasted',
      kind: 'image',
      mimeType: 'image/webp',
    });
    expect(localBody.attachments[2]?.localPath.endsWith('.webp')).toBe(true);
    expect(localBody.attachments[3]).toMatchObject({
      name: 'notes.txt',
      kind: 'file',
      mimeType: 'text/plain',
    });
    expect(localBody.attachments[3]?.localPath.endsWith('.txt')).toBe(true);
  });
});
