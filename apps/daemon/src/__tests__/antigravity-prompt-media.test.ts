import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FileAttachment } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildAcpPromptBlocks } from '../providers/antigravity/itemMapper';
import {
  ANTIGRAVITY_INLINE_MEDIA_BUDGET_BYTES,
  type VisionImageResizer,
} from '../providers/antigravity/promptMedia';

function makeImageAttachment(id: string, name: string, localPath: string, sizeBytes: number): FileAttachment {
  return {
    id,
    workspaceId: 'ws_media',
    kind: 'image',
    name,
    mimeType: 'image/png',
    sizeBytes,
    localPath,
    assetUrl: `/api/attachments/${id}/raw`,
  };
}

describe('Antigravity prompt media compliance', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('passes small images through verbatim and injects localPath metadata into the text block', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-media-small-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const imgPath = path.join(tmp, 'small.png');
    const rawBytes = Buffer.from('tiny-png-payload');
    await fs.writeFile(imgPath, rawBytes);

    let resizerCalls = 0;
    const resizer: VisionImageResizer = {
      resize: async () => {
        resizerCalls += 1;
        return null;
      },
    };

    const blocks = (await buildAcpPromptBlocks(
      {
        text: 'Inspect this image',
        modelId: 'alpha',
        thinkingLevel: 'high',
        attachments: [makeImageAttachment('att_1', 'small.png', imgPath, rawBytes.byteLength)],
      },
      { accessMode: 'full', resizer },
    )) as Array<Record<string, unknown>>;

    expect(resizerCalls).toBe(0);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.type).toBe('text');
    expect(String(blocks[0]?.text)).toContain(`path="${imgPath}"`);
    expect(String(blocks[0]?.text)).toContain('[Attached image: small.png');
    expect(blocks[1]).toEqual({
      type: 'image',
      mimeType: 'image/png',
      data: rawBytes.toString('base64'),
    });
  });

  it('resizes oversized images into JPEG previews while referencing original localPath', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-media-resize-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const imgPath = path.join(tmp, 'large.png');
    const rawBytes = Buffer.alloc(2 * 1024 * 1024, 7);
    await fs.writeFile(imgPath, rawBytes);
    const compressedBytes = Buffer.from('jpeg-compressed');

    const resizer: VisionImageResizer = {
      resize: async (_att, tier) => {
        expect(tier.maxDimension).toBe(1600);
        return { bytes: compressedBytes, mimeType: 'image/jpeg' };
      },
    };

    const blocks = (await buildAcpPromptBlocks(
      {
        text: 'Crop subtitles',
        modelId: 'alpha',
        thinkingLevel: 'high',
        attachments: [makeImageAttachment('att_big', 'large.png', imgPath, rawBytes.byteLength)],
      },
      { accessMode: 'full', resizer },
    )) as Array<Record<string, unknown>>;

    expect(blocks).toHaveLength(2);
    expect(String(blocks[0]?.text)).toContain('inline preview resized for vision');
    expect(String(blocks[0]?.text)).toContain(`path="${imgPath}"`);
    expect(blocks[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: compressedBytes.toString('base64'),
    });
  });

  it('stays within inline budget by downgrading overflow images to path-only in full mode', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-media-budget-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const files: FileAttachment[] = [];
    for (let i = 0; i < 4; i += 1) {
      const p = path.join(tmp, `shot-${i}.png`);
      const buf = Buffer.alloc(200, i + 1);
      await fs.writeFile(p, buf);
      files.push(makeImageAttachment(`att_${i}`, `shot-${i}.png`, p, buf.byteLength));
    }

    const resizer: VisionImageResizer = {
      resize: async () => ({ bytes: Buffer.alloc(150, 9), mimeType: 'image/jpeg' }),
    };

    const blocks = (await buildAcpPromptBlocks(
      {
        text: 'Batch process',
        modelId: 'alpha',
        thinkingLevel: 'high',
        attachments: files,
      },
      {
        accessMode: 'full',
        budgetBytes: 350,
        passthroughMaxBytes: 100,
        resizer,
      },
    )) as Array<Record<string, unknown>>;

    const imageBlocks = blocks.filter((b) => b.type === 'image');
    const totalInlineBytes = imageBlocks.reduce(
      (sum, b) => sum + Buffer.from(String(b.data), 'base64').byteLength,
      0,
    );
    expect(imageBlocks).toHaveLength(2);
    expect(totalInlineBytes).toBeLessThanOrEqual(350);
    expect(String(blocks[0]?.text)).toContain('inline preview omitted due to provider 30MB media limit');
    expect(String(blocks[0]?.text)).toContain(files[2]!.localPath);
    expect(String(blocks[0]?.text)).toContain(files[3]!.localPath);
  });

  it('throws a clear error in mcp-only mode when images exceed the inline budget', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-media-mcponly-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const p1 = path.join(tmp, 'a.png');
    const p2 = path.join(tmp, 'b.png');
    await fs.writeFile(p1, Buffer.alloc(300, 1));
    await fs.writeFile(p2, Buffer.alloc(300, 2));

    const resizer: VisionImageResizer = {
      resize: async () => null,
    };

    await expect(
      buildAcpPromptBlocks(
        {
          text: 'Inspect',
          modelId: 'alpha',
          thinkingLevel: 'high',
          attachments: [
            makeImageAttachment('att_a', 'a.png', p1, 300),
            makeImageAttachment('att_b', 'b.png', p2, 300),
          ],
        },
        {
          accessMode: 'mcp-only',
          budgetBytes: 400,
          passthroughMaxBytes: 100,
          resizer,
        },
      ),
    ).rejects.toThrow('图片总大小超过 Antigravity 30MB 限制');
    expect(ANTIGRAVITY_INLINE_MEDIA_BUDGET_BYTES).toBe(20 * 1024 * 1024);
  });

  it('sniffs mislabeled historical passthrough images and updates inline mimeType and metadata note', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-media-sniff-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const imgPath = path.join(tmp, 'legacy.png');
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    await fs.writeFile(imgPath, jpegBytes);

    const blocks = (await buildAcpPromptBlocks(
      {
        text: 'Inspect legacy image',
        modelId: 'alpha',
        thinkingLevel: 'high',
        attachments: [makeImageAttachment('att_legacy', 'legacy.png', imgPath, jpegBytes.byteLength)],
      },
      { accessMode: 'full' },
    )) as Array<Record<string, unknown>>;

    expect(blocks).toHaveLength(2);
    expect(String(blocks[0]?.text)).toContain(
      `[Attached image: legacy.png (image/jpeg, ${jpegBytes.byteLength} bytes)]`,
    );
    expect(blocks[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: jpegBytes.toString('base64'),
    });
  });

  it('passes sniffed mimeType into resizer for oversized mislabeled images', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-media-sniff-resize-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const imgPath = path.join(tmp, 'legacy-big.gif');
    const jpegBytes = Buffer.alloc(2 * 1024 * 1024, 0x00);
    jpegBytes[0] = 0xff;
    jpegBytes[1] = 0xd8;
    jpegBytes[2] = 0xff;
    jpegBytes[3] = 0xe0;
    await fs.writeFile(imgPath, jpegBytes);

    let seenMimeType: string | null = null;
    const resizer: VisionImageResizer = {
      resize: async (att) => {
        seenMimeType = att.mimeType;
        return { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mimeType: 'image/jpeg' };
      },
    };

    const blocks = (await buildAcpPromptBlocks(
      {
        text: 'Resize legacy image',
        modelId: 'alpha',
        thinkingLevel: 'high',
        attachments: [
          {
            ...makeImageAttachment('att_big_gif', 'legacy-big.gif', imgPath, jpegBytes.byteLength),
            mimeType: 'image/gif',
          },
        ],
      },
      { accessMode: 'full', resizer },
    )) as Array<Record<string, unknown>>;

    expect(seenMimeType).toBe('image/jpeg');
    expect(String(blocks[0]?.text)).toContain(
      `[Attached image: legacy-big.gif (image/jpeg, ${jpegBytes.byteLength} bytes; inline preview resized for vision`,
    );
    expect(blocks[1]?.mimeType).toBe('image/jpeg');
  });
});
