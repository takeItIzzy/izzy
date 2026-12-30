import { describe, expect, it } from 'vitest';
import { formatAttachmentMeta } from '../ChatAttachmentCard';

describe('formatAttachmentMeta', () => {
  it('formats standard extensions in uppercase with formatted size', () => {
    expect(formatAttachmentMeta('design-spec.pdf', 1536)).toBe('PDF · 1.5 KB');
    expect(formatAttachmentMeta('src/features/chat/Composer.tsx', 2048)).toBe('TSX · 2.0 KB');
    expect(formatAttachmentMeta('archive.tar.gz', 1024 * 1024)).toBe('GZ · 1.0 MB');
  });

  it('falls back to FILE for dotfiles, missing extensions, and overly long extensions', () => {
    expect(formatAttachmentMeta('.env', 42)).toBe('FILE · 42 B');
    expect(formatAttachmentMeta('Makefile', 512)).toBe('FILE · 512 B');
    expect(formatAttachmentMeta('readme.markdownlong', 900)).toBe('FILE · 900 B');
  });
});
