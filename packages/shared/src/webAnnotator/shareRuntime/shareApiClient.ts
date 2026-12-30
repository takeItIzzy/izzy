import type {
  PublicShareComment,
  PublicShareMeta,
  ShareActionStep,
} from '../../domain/share';
import {
  generateRandomShareAuthorName,
  pickShareVisitorPalette,
  type ShareVisitorPalette,
} from '../../domain/shareTheme';
import type { WebElementAnchor } from '../../domain/webAnnotation';

const AUTHOR_NAME_STORAGE_KEY = '__izzy_share_author_name__';
const AUTHOR_KEY_STORAGE_KEY = '__izzy_share_author_key__';

function readStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage quota or privacy mode errors
  }
}

function ensureAuthorKey(): string {
  const existing = readStorage(AUTHOR_KEY_STORAGE_KEY);
  if (existing && existing.length >= 16) return existing;
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  writeStorage(AUTHOR_KEY_STORAGE_KEY, key);
  return key;
}

export class ShareApiClient {
  private lastCommentsEtag: string | null = null;
  readonly authorKey: string;
  readonly visitorPalette: ShareVisitorPalette;

  constructor() {
    this.authorKey = ensureAuthorKey();
    this.visitorPalette = pickShareVisitorPalette(this.authorKey);
  }

  getAuthorName(): string {
    const existing = readStorage(AUTHOR_NAME_STORAGE_KEY).trim();
    if (existing) return existing;
    const generated = generateRandomShareAuthorName();
    writeStorage(AUTHOR_NAME_STORAGE_KEY, generated);
    return generated;
  }

  setAuthorName(name: string): void {
    writeStorage(AUTHOR_NAME_STORAGE_KEY, name.trim().slice(0, 60));
  }

  async fetchMeta(): Promise<PublicShareMeta | null> {
    try {
      const res = await fetch('/__izzy_share__/meta', { credentials: 'same-origin' });
      if (!res.ok) return null;
      return (await res.json()) as PublicShareMeta;
    } catch {
      return null;
    }
  }

  async fetchComments(): Promise<PublicShareComment[] | null> {
    try {
      const headers: Record<string, string> = { 'X-Share-Author-Key': this.authorKey };
      if (this.lastCommentsEtag) {
        headers['If-None-Match'] = this.lastCommentsEtag;
      }
      const res = await fetch('/__izzy_share__/comments', {
        credentials: 'same-origin',
        headers,
      });
      if (res.status === 304) return null;
      if (!res.ok) return null;
      this.lastCommentsEtag = res.headers.get('etag');
      const data = (await res.json()) as { comments?: PublicShareComment[] };
      return Array.isArray(data.comments) ? data.comments : [];
    } catch {
      return null;
    }
  }

  async submitComment(input: {
    readonly authorName: string;
    readonly authorColor?: string;
    readonly text: string;
    readonly routePath: string;
    readonly pageTitle: string;
    readonly artifactVersionId?: string;
    readonly anchor: WebElementAnchor;
    readonly actionTrail: readonly ShareActionStep[];
    readonly snapshot?: { readonly blob: Blob; readonly width: number; readonly height: number } | null;
  }): Promise<PublicShareComment> {
    const form = new FormData();
    const payload = {
      authorName: input.authorName.trim(),
      ...(input.authorColor ? { authorColor: input.authorColor } : {}),
      text: input.text.trim(),
      routePath: input.routePath,
      pageTitle: input.pageTitle,
      ...(input.artifactVersionId ? { artifactVersionId: input.artifactVersionId } : {}),
      anchor: input.anchor,
      actionTrail: input.actionTrail,
      ...(input.snapshot
        ? { snapshotWidth: input.snapshot.width, snapshotHeight: input.snapshot.height }
        : {}),
    };
    form.set('payload', JSON.stringify(payload));
    if (input.snapshot) {
      form.set('snapshot', input.snapshot.blob, 'snapshot.jpg');
    }

    const res = await fetch('/__izzy_share__/comments', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Share-Author-Key': this.authorKey },
      body: form,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `提交失败 (${res.status})`);
    }
    this.lastCommentsEtag = null;
    const data = (await res.json()) as { comment: PublicShareComment };
    return data.comment;
  }

  async deleteComment(commentId: string): Promise<void> {
    const res = await fetch(`/__izzy_share__/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'X-Share-Author-Key': this.authorKey },
    });
    if (!res.ok && res.status !== 204) {
      throw new Error(`删除失败 (${res.status})`);
    }
    this.lastCommentsEtag = null;
  }
}
