import { useCallback, useEffect, useState } from 'react';
import {
  replaceTopWorkspaceSession,
  resolveRunPathStack,
  stackKeysEqual,
} from './mobileRouteStack';
import {
  buildMobileRouteQuery,
  parseInitialMobileTab,
  type MobilePrimaryTab,
  type MobileRouteState,
  type MobileStackEntry,
} from './mobileRouteTypes';

const HISTORY_MARKER = '__izzyMobileRoute';

export interface HistoryRoutePayload {
  readonly [HISTORY_MARKER]: true;
  readonly seq?: number;
  readonly route: MobileRouteState;
}

export interface MobileHistoryAdapter {
  readonly getState: () => unknown;
  readonly getHref: () => string;
  readonly replaceState: (state: HistoryRoutePayload, url: string) => void;
  readonly pushState: (state: HistoryRoutePayload, url: string) => void;
  readonly back: () => void;
  readonly go: (delta: number) => void;
}

interface TrailEntry {
  readonly seq: number;
  readonly route: MobileRouteState;
}

function isHistoryRouteState(raw: unknown): raw is HistoryRoutePayload {
  return Boolean(
    raw &&
    typeof raw === 'object' &&
    (raw as Record<string, unknown>)[HISTORY_MARKER] === true &&
    typeof (raw as Record<string, unknown>).route === 'object',
  );
}

function routesEqual(a: MobileRouteState, b: MobileRouteState): boolean {
  return a.tab === b.tab && stackKeysEqual(a.stack, b.stack);
}

function createBrowserHistoryAdapter(): MobileHistoryAdapter | null {
  if (typeof window === 'undefined') return null;
  return {
    getState: () => window.history.state,
    getHref: () => window.location.href,
    replaceState: (state, url) => window.history.replaceState(state, '', url),
    pushState: (state, url) => window.history.pushState(state, '', url),
    back: () => window.history.back(),
    go: (delta) => window.history.go(delta),
  };
}

export function createMobileRouterController(opts: {
  readonly initialRoute: MobileRouteState;
  readonly history: MobileHistoryAdapter | null;
  readonly onChange: (route: MobileRouteState, animateTransition: boolean) => void;
}) {
  const { history, onChange } = opts;
  let route: MobileRouteState = opts.initialRoute;
  let nextSeq = 1;
  let trail: TrailEntry[] = [{ seq: 0, route }];
  let trailIdx = 0;
  const ignoredProgrammaticSeqs = new Set<number>();

  const emit = (next: MobileRouteState, animateTransition: boolean) => {
    route = next;
    onChange(next, animateTransition);
  };

  const init = () => {
    if (!history) return;
    const raw = history.getState();
    if (!isHistoryRouteState(raw)) {
      history.replaceState({ [HISTORY_MARKER]: true, seq: 0, route }, history.getHref());
    } else if (typeof raw.seq === 'number') {
      trail = [{ seq: raw.seq, route: raw.route }];
      trailIdx = 0;
      nextSeq = Math.max(nextSeq, raw.seq + 1);
    }
  };

  const handlePopState = (rawState: unknown) => {
    if (isHistoryRouteState(rawState)) {
      const nextRoute = rawState.route;
      const seq = rawState.seq;
      if (typeof seq === 'number' && ignoredProgrammaticSeqs.has(seq)) {
        ignoredProgrammaticSeqs.delete(seq);
        if (!routesEqual(route, nextRoute) && history) {
          const curSeq = trail[trailIdx]?.seq ?? nextSeq++;
          trail[trailIdx] = { seq: curSeq, route };
          history.replaceState(
            { [HISTORY_MARKER]: true, seq: curSeq, route },
            buildMobileRouteQuery(route),
          );
        }
        return;
      }
      ignoredProgrammaticSeqs.clear();
      const foundIdx = typeof seq === 'number' ? trail.findIndex((item) => item.seq === seq) : -1;
      if (foundIdx >= 0) {
        trailIdx = foundIdx;
        trail[foundIdx] = { seq: trail[foundIdx]!.seq, route: nextRoute };
      } else {
        const fallbackSeq = typeof seq === 'number' ? seq : nextSeq++;
        trail = [{ seq: fallbackSeq, route: nextRoute }];
        trailIdx = 0;
        nextSeq = Math.max(nextSeq, fallbackSeq + 1);
      }
      emit(nextRoute, false);
      return;
    }

    ignoredProgrammaticSeqs.clear();
    const nextRoute =
      route.stack.length > 0 ? { ...route, stack: route.stack.slice(0, -1) } : route;
    emit(nextRoute, false);
  };

  const commitReplaceCurrent = (next: MobileRouteState) => {
    const seq = ignoredProgrammaticSeqs.size > 0 ? nextSeq++ : (trail[trailIdx]?.seq ?? nextSeq++);
    const nextTrail = [...trail];
    nextTrail[trailIdx] = { seq, route: next };
    trail = nextTrail;
    emit(next, true);
    history?.replaceState(
      { [HISTORY_MARKER]: true, seq, route: next },
      buildMobileRouteQuery(next),
    );
  };

  const commitPushEntry = (next: MobileRouteState) => {
    const seq = nextSeq++;
    trail = [...trail.slice(0, trailIdx + 1), { seq, route: next }];
    trailIdx = trail.length - 1;
    history?.pushState({ [HISTORY_MARKER]: true, seq, route: next }, buildMobileRouteQuery(next));
  };

  const applyNextStack = (prev: MobileRouteState, nextStack: readonly MobileStackEntry[]) => {
    if (stackKeysEqual(prev.stack, nextStack)) return;

    const idx = trailIdx;
    let matchIdx = -1;
    for (let i = idx - 1; i >= 0; i--) {
      const entry = trail[i]!;
      if (entry.route.tab === prev.tab && stackKeysEqual(entry.route.stack, nextStack)) {
        matchIdx = i;
        break;
      }
    }
    if (
      matchIdx >= 0 &&
      ignoredProgrammaticSeqs.size === 0 &&
      history &&
      isHistoryRouteState(history.getState())
    ) {
      const targetEntry = trail[matchIdx]!;
      ignoredProgrammaticSeqs.add(targetEntry.seq);
      trailIdx = matchIdx;
      emit(targetEntry.route, true);
      history.go(matchIdx - idx);
      return;
    }

    if (
      nextStack.length > prev.stack.length &&
      stackKeysEqual(prev.stack, nextStack.slice(0, prev.stack.length))
    ) {
      for (let len = prev.stack.length + 1; len <= nextStack.length; len++) {
        commitPushEntry({ ...prev, stack: nextStack.slice(0, len) });
      }
      emit({ ...prev, stack: nextStack }, true);
      return;
    }

    if (nextStack.length > 1) {
      let commonPrefixLen = 0;
      const limit = Math.min(prev.stack.length, nextStack.length);
      while (
        commonPrefixLen < limit &&
        stackKeysEqual([prev.stack[commonPrefixLen]!], [nextStack[commonPrefixLen]!])
      ) {
        commonPrefixLen += 1;
      }
      const baseLen = Math.max(1, commonPrefixLen + 1);
      if (baseLen < nextStack.length) {
        commitReplaceCurrent({ ...prev, stack: nextStack.slice(0, baseLen) });
        for (let len = baseLen + 1; len <= nextStack.length; len++) {
          commitPushEntry({ ...prev, stack: nextStack.slice(0, len) });
        }
        emit({ ...prev, stack: nextStack }, true);
        return;
      }
    }

    commitReplaceCurrent({ ...prev, stack: nextStack });
  };

  const resetRoot = (next: MobileRouteState) => {
    const seq = nextSeq++;
    trail = [{ seq, route: next }];
    trailIdx = 0;
    emit(next, true);
    history?.replaceState(
      { [HISTORY_MARKER]: true, seq, route: next },
      buildMobileRouteQuery(next),
    );
  };

  return {
    getRoute: () => route,
    init,
    handlePopState,
    setTab: (tab: MobilePrimaryTab) => resetRoot({ tab, stack: [] }),
    push: (entry: MobileStackEntry) => {
      const next: MobileRouteState = { ...route, stack: [...route.stack, entry] };
      commitPushEntry(next);
      emit(next, true);
    },
    replaceTop: (entry: MobileStackEntry) => {
      const nextStack = route.stack.length > 0 ? [...route.stack.slice(0, -1), entry] : [entry];
      commitReplaceCurrent({ ...route, stack: nextStack });
    },
    navigateToRunPath: (workspaceId: string, runPath: readonly string[]) => {
      applyNextStack(route, resolveRunPathStack(route.stack, workspaceId, runPath));
    },
    replaceTopWorkspace: (workspaceId: string) => {
      applyNextStack(route, replaceTopWorkspaceSession(route.stack, workspaceId));
    },
    pop: () => {
      if (route.stack.length === 0) return;
      const expected: MobileRouteState = { ...route, stack: route.stack.slice(0, -1) };
      const prevTrail = trailIdx > 0 ? trail[trailIdx - 1] : null;
      if (
        ignoredProgrammaticSeqs.size === 0 &&
        history &&
        isHistoryRouteState(history.getState()) &&
        prevTrail &&
        routesEqual(prevTrail.route, expected)
      ) {
        ignoredProgrammaticSeqs.add(prevTrail.seq);
        trailIdx -= 1;
        emit(expected, true);
        history.back();
        return;
      }
      commitReplaceCurrent(expected);
    },
    resetToWorkspace: (workspaceId: string) =>
      resetRoot({ tab: 'workspaces', stack: [{ kind: 'workspace', workspaceId }] }),
  };
}

interface MobileRouterState {
  readonly route: MobileRouteState;
  readonly animateTransition: boolean;
}

export function useMobileRouter() {
  const [routerState, setRouterState] = useState<MobileRouterState>(() => ({
    route:
      typeof window === 'undefined'
        ? { tab: 'workspaces', stack: [] }
        : { tab: parseInitialMobileTab(window.location.search), stack: [] },
    animateTransition: true,
  }));
  const [controller] = useState(() =>
    createMobileRouterController({
      initialRoute: routerState.route,
      history: createBrowserHistoryAdapter(),
      onChange: (nextRoute, animateTransition) =>
        setRouterState({ route: nextRoute, animateTransition }),
    }),
  );

  useEffect(() => {
    controller.init();
    const onPopState = (event: PopStateEvent) => controller.handlePopState(event.state);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [controller]);

  const setTab = useCallback((tab: MobilePrimaryTab) => controller.setTab(tab), [controller]);
  const push = useCallback((entry: MobileStackEntry) => controller.push(entry), [controller]);
  const replaceTop = useCallback(
    (entry: MobileStackEntry) => controller.replaceTop(entry),
    [controller],
  );
  const navigateToRunPath = useCallback(
    (workspaceId: string, runPath: readonly string[]) =>
      controller.navigateToRunPath(workspaceId, runPath),
    [controller],
  );
  const replaceTopWorkspace = useCallback(
    (workspaceId: string) => controller.replaceTopWorkspace(workspaceId),
    [controller],
  );
  const pop = useCallback(() => controller.pop(), [controller]);
  const resetToWorkspace = useCallback(
    (workspaceId: string) => controller.resetToWorkspace(workspaceId),
    [controller],
  );

  return {
    route: routerState.route,
    animateTransition: routerState.animateTransition,
    setTab,
    push,
    replaceTop,
    navigateToRunPath,
    replaceTopWorkspace,
    pop,
    resetToWorkspace,
  };
}
