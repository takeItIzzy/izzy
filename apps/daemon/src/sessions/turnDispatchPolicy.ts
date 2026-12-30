import type { QuoteReference, Session, Workspace } from '@izzy/shared';
import type { SessionAccessMode } from '../providers/types';
import { DEFAULT_SIDE_SESSION_TITLE, deriveSessionTitle } from './promptComposer';

export function resolveSessionAccessMode(session: Pick<Session, 'kind'>): SessionAccessMode {
  return session.kind === 'side' ? 'read-only' : 'full';
}

export function shouldRunAfterTurnGitRefresh(session: Pick<Session, 'kind'>): boolean {
  return session.kind !== 'side';
}

export function shouldAcceptArtifactCandidates(session: Pick<Session, 'kind'>): boolean {
  return session.kind !== 'side';
}

export function resolveTurnTitles(opts: {
  readonly session: Pick<Session, 'kind' | 'title' | 'turnCount'>;
  readonly workspace: Pick<Workspace, 'title'>;
  readonly userText: string;
  readonly quotes?: readonly QuoteReference[];
  readonly defaultWorkspaceTitle: string;
}): { readonly nextWorkspaceTitle: string; readonly nextSessionTitle: string } {
  const isFirstTurn = opts.session.turnCount === 0;
  if (opts.session.kind === 'side') {
    const nextSessionTitle =
      isFirstTurn && opts.session.title === DEFAULT_SIDE_SESSION_TITLE
        ? deriveSessionTitle(opts.userText, opts.quotes?.[0]?.quote ?? '', opts.session.title)
        : opts.session.title;
    return {
      nextWorkspaceTitle: opts.workspace.title,
      nextSessionTitle,
    };
  }

  const nextWorkspaceTitle =
    isFirstTurn && opts.workspace.title === opts.defaultWorkspaceTitle
      ? deriveSessionTitle(opts.userText, '', opts.workspace.title)
      : opts.workspace.title;

  const isDefaultSessionTitle =
    opts.session.title === opts.defaultWorkspaceTitle || opts.session.title === '新会话';
  const nextSessionTitle =
    isFirstTurn && isDefaultSessionTitle
      ? deriveSessionTitle(opts.userText, opts.quotes?.[0]?.quote ?? '', opts.session.title)
      : opts.session.title;

  return {
    nextWorkspaceTitle,
    nextSessionTitle,
  };
}
