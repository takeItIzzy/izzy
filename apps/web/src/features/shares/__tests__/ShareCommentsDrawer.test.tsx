import type { ShareComment, ShareMeta } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { TooltipProvider } from '@/components/ui/tooltip';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ShareCommentCard } from '../ShareCommentCard';
import {
  filterVisibleShareComments,
  resolveShareCommentMatchState,
  ShareCommentsDrawer,
  willStatusLeaveFilter,
} from '../ShareCommentsDrawer';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

const SAMPLE_SHARE: ShareMeta = {
  id: 'shr_1',
  workspaceId: 'ws_1',
  title: 'Demo HTML',
  token: 'abcdefgh12',
  shareUrl: 'https://s-abcdefgh12.example.com/',
  target: { kind: 'artifact_html', artifactId: 'art_1', versionMode: 'follow_latest' },
  status: 'active',
  allowComments: true,
  hasPasscode: false,
  expiresAt: null,
  openCommentCount: 1,
  unreadCommentCount: 0,
  totalCommentCount: 2,
  lastCommentAt: 200,
  createdAt: 100,
  updatedAt: 200,
};

function makeComment(id: string, status: ShareComment['status']): ShareComment {
  return {
    id,
    shareId: 'shr_1',
    workspaceId: 'ws_1',
    authorName: '山岚狐狸',
    text: `comment-${id}`,
    status,
    unread: false,
    routePath: '/',
    pageTitle: 'Demo',
    anchor: {
      elementKey: `el_${id}`,
      selector: 'div',
      tagName: 'div',
      textExcerpt: 'Hi',
      htmlSnippet: '<div>Hi</div>',
      rect: { x: 0, y: 0, width: 100, height: 40 },
      viewport: { width: 1280, height: 720 },
      pinAnchorRatio: { rx: 0.5, ry: 0.5 },
    },
    actionTrail: [],
    createdAt: 100,
    updatedAt: 100,
  };
}

describe('ShareCommentsDrawer helpers', () => {
  it('determines whether a status transition removes a comment from the active filter', () => {
    expect(willStatusLeaveFilter('all', 'resolved')).toBe(false);
    expect(willStatusLeaveFilter('all', 'open')).toBe(false);
    expect(willStatusLeaveFilter('unresolved', 'resolved')).toBe(true);
    expect(willStatusLeaveFilter('unresolved', 'open')).toBe(false);
    expect(willStatusLeaveFilter('unresolved', 'discussed')).toBe(false);
    expect(willStatusLeaveFilter('resolved', 'open')).toBe(true);
    expect(willStatusLeaveFilter('resolved', 'discussed')).toBe(true);
    expect(willStatusLeaveFilter('resolved', 'resolved')).toBe(false);
  });

  it('retains leaving comments during exit transition and drops them once cleared', () => {
    const openComment = makeComment('open_1', 'open');
    const resolvedComment = makeComment('res_1', 'resolved');
    const comments = [openComment, resolvedComment];

    expect(
      filterVisibleShareComments(comments, 'unresolved', new Set(['res_1'])).map((c) => c.id),
    ).toEqual(['open_1', 'res_1']);
    expect(filterVisibleShareComments(comments, 'unresolved', new Set()).map((c) => c.id)).toEqual([
      'open_1',
    ]);

    expect(
      filterVisibleShareComments(comments, 'resolved', new Set(['open_1'])).map((c) => c.id),
    ).toEqual(['open_1', 'res_1']);
    expect(filterVisibleShareComments(comments, 'resolved', new Set()).map((c) => c.id)).toEqual([
      'res_1',
    ]);

    expect(filterVisibleShareComments(comments, 'all', new Set()).map((c) => c.id)).toEqual([
      'open_1',
      'res_1',
    ]);
  });

  it('distinguishes on_screen, stale_version, hidden_state, and different_route without false stale tags', () => {
    const baseComment = {
      ...makeComment('c_1', 'open'),
      artifactVersionId: 'av_1',
    };

    // Updated version but DOM still matches -> on_screen (no stale tag!)
    expect(
      resolveShareCommentMatchState({
        shareTargetKind: 'artifact_html',
        comment: baseComment,
        currentRoutePath: '/',
        matchedElementKeys: new Set(['el_c_1']),
        currentArtifactVersionId: 'av_2',
      }),
    ).toBe('on_screen');

    // Updated version and DOM missing -> stale_version
    expect(
      resolveShareCommentMatchState({
        shareTargetKind: 'artifact_html',
        comment: baseComment,
        currentRoutePath: '/',
        matchedElementKeys: new Set(),
        currentArtifactVersionId: 'av_2',
      }),
    ).toBe('stale_version');

    // Same version and DOM missing -> hidden_state
    expect(
      resolveShareCommentMatchState({
        shareTargetKind: 'artifact_html',
        comment: baseComment,
        currentRoutePath: '/',
        matchedElementKeys: new Set(),
        currentArtifactVersionId: 'av_1',
      }),
    ).toBe('hidden_state');

    // Local server on different route -> different_route
    expect(
      resolveShareCommentMatchState({
        shareTargetKind: 'local_server',
        comment: { ...baseComment, routePath: '/settings' },
        currentRoutePath: '/home',
        matchedElementKeys: new Set(),
      }),
    ).toBe('different_route');
  });
});

describe('ShareCommentsDrawer SSR rendering', () => {
  const baseProps = {
    activeShareId: 'shr_1',
    onSelectShare: vi.fn(),
    onClose: vi.fn(),
    currentRoutePath: '/',
    matchedElementKeys: new Set<string>(),
    onFocusComment: vi.fn(),
  };

  it('renders nothing when no share exists', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ShareCommentsDrawer {...baseProps} open={false} shares={[]} activeShareId={null} />
      </TooltipProvider>,
    );
    expect(html).toBe('');
  });

  it('stays mounted with closed state and inert when closed with an existing share', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ShareCommentsDrawer {...baseProps} open={false} shares={[SAMPLE_SHARE]} />
      </TooltipProvider>,
    );
    const drawerTag = html.match(/<div[^>]*data-share-comments-drawer=""[^>]*>/)?.[0] ?? '';
    expect(drawerTag).toContain('data-state="closed"');
    expect(drawerTag).toContain('aria-hidden="true"');
    expect(drawerTag).toContain('inert=""');
  });

  it('renders open state without inert when open', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ShareCommentsDrawer {...baseProps} open shares={[SAMPLE_SHARE]} />
      </TooltipProvider>,
    );
    const drawerTag = html.match(/<div[^>]*data-share-comments-drawer=""[^>]*>/)?.[0] ?? '';
    expect(drawerTag).toContain('data-state="open"');
    expect(drawerTag).not.toContain('data-state="closed"');
    expect(drawerTag).not.toContain('aria-hidden="true"');
    expect(drawerTag).not.toContain('inert=""');
  });
});

describe('ShareCommentCard match-state icons and thumbnail sizing', () => {
  const cardCallbacks = {
    selected: false,
    onToggleSelect: vi.fn(),
    onFocus: vi.fn(),
    onChangeStatus: vi.fn(),
    onDelete: vi.fn(),
  };

  it('renders icon with tooltip aria-label instead of raw stale text and caps small screenshots', () => {
    const comment: ShareComment = {
      ...makeComment('c_stale', 'open'),
      snapshotUrl: '/api/share-snapshots/snap_1.jpg',
      snapshotWidth: 84,
      snapshotHeight: 34,
    };
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ShareCommentCard {...cardCallbacks} comment={comment} matchState="stale_version" />
      </TooltipProvider>,
    );
    expect(html).toContain('data-match-state="stale_version"');
    expect(html).toContain('aria-label="页面已更新，原标注元素在当前版本未找到"');
    expect(html).not.toContain('>旧版本<');
    expect(html).not.toContain('>交互态<');
    expect(html).toContain('w-auto max-w-full');
    expect(html).toContain('max-width:min(100%, 84px)');
  });

  it('renders hidden_state icon with explanatory tooltip aria-label instead of raw text', () => {
    const comment: ShareComment = {
      ...makeComment('c_hidden', 'open'),
      snapshotUrl: '/api/share-snapshots/snap_2.jpg',
      snapshotWidth: 92,
      snapshotHeight: 36,
    };
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ShareCommentCard {...cardCallbacks} comment={comment} matchState="hidden_state" />
      </TooltipProvider>,
    );
    expect(html).toContain('data-match-state="hidden_state"');
    expect(html).toContain('aria-label="元素未在当前视图显示，可能处于弹窗或折叠等交互态中"');
    expect(html).not.toContain('>旧版本<');
    expect(html).not.toContain('>交互态<');
    expect(html).toContain('w-auto max-w-full');
    expect(html).toContain('max-width:min(100%, 92px)');
  });
});
