import type { WebAnnotationComment } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import type { WorkbenchState } from './storeTypes';
import type {
  AddWebAnnotationCommentInput,
  DraftWebAnnotationGroup,
  DraftWebScreenshot,
  WebAnnotationStoreSlice,
} from './webAnnotationStoreTypes';

export const DRAFT_WEB_ANNOTATION_WORKSPACE_KEY = '__draft__';
export const MAX_WEB_SCREENSHOTS_PER_WORKSPACE = 30;

let groupSeq = 1;
let commentSeq = 1;

export function resolveWebAnnotationWorkspaceKey(workspaceId: string | null | undefined): string {
  return workspaceId ?? DRAFT_WEB_ANNOTATION_WORKSPACE_KEY;
}

export function revokeDraftWebScreenshot(screenshot: DraftWebScreenshot | undefined): void {
  if (!screenshot) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(screenshot.objectUrl);
  }
}

export function countWorkspaceScreenshots(groups: readonly DraftWebAnnotationGroup[]): number {
  let count = 0;
  for (const g of groups) {
    if (g.screenshot) count += 1;
  }
  return count;
}

export function reduceAddWebAnnotationComment(
  map: Readonly<Record<string, readonly DraftWebAnnotationGroup[]>>,
  input: AddWebAnnotationCommentInput,
): {
  readonly nextMap: Record<string, readonly DraftWebAnnotationGroup[]>;
  readonly group: DraftWebAnnotationGroup;
  readonly unusedScreenshot?: DraftWebScreenshot;
} {
  const now = input.now ?? Date.now();
  const text = input.commentText.trim();
  const existingList = map[input.workspaceKey] ?? [];
  const comment: WebAnnotationComment = {
    id: `wac_${now.toString(36)}_${commentSeq++}`,
    text,
    createdAt: now,
  };

  const matchIdx = existingList.findIndex(
    (g) =>
      g.source.sourceKey === input.source.sourceKey &&
      g.anchor.elementKey === input.anchor.elementKey,
  );

  if (matchIdx >= 0) {
    const existing = existingList[matchIdx]!;
    const keepExistingShot = Boolean(existing.screenshot);
    const updated: DraftWebAnnotationGroup = {
      ...existing,
      source: input.source,
      anchor: input.anchor,
      comments: [...existing.comments, comment],
      screenshot: existing.screenshot ?? input.screenshot,
      updatedAt: now,
    };
    const nextList = [...existingList];
    nextList[matchIdx] = updated;
    return {
      nextMap: { ...map, [input.workspaceKey]: nextList },
      group: updated,
      unusedScreenshot: keepExistingShot ? input.screenshot : undefined,
    };
  }

  const created: DraftWebAnnotationGroup = {
    id: `wag_${now.toString(36)}_${groupSeq++}`,
    workspaceKey: input.workspaceKey,
    source: input.source,
    anchor: input.anchor,
    comments: [comment],
    ...(input.screenshot ? { screenshot: input.screenshot } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return {
    nextMap: {
      ...map,
      [input.workspaceKey]: [...existingList, created],
    },
    group: created,
  };
}

export function reduceDeleteWebAnnotationComment(
  map: Readonly<Record<string, readonly DraftWebAnnotationGroup[]>>,
  workspaceKey: string,
  groupId: string,
  commentId: string,
): {
  readonly nextMap: Record<string, readonly DraftWebAnnotationGroup[]>;
  readonly removedScreenshots: DraftWebScreenshot[];
} {
  const list = map[workspaceKey];
  if (!list || list.length === 0) {
    return { nextMap: { ...map }, removedScreenshots: [] };
  }

  const removedScreenshots: DraftWebScreenshot[] = [];
  const nextList: DraftWebAnnotationGroup[] = [];
  let changed = false;

  for (const group of list) {
    if (group.id !== groupId) {
      nextList.push(group);
      continue;
    }
    const nextComments = group.comments.filter((c) => c.id !== commentId);
    if (nextComments.length === group.comments.length) {
      nextList.push(group);
      continue;
    }
    changed = true;
    if (nextComments.length === 0) {
      if (group.screenshot) removedScreenshots.push(group.screenshot);
    } else {
      nextList.push({ ...group, comments: nextComments, updatedAt: Date.now() });
    }
  }

  if (!changed) {
    return { nextMap: { ...map }, removedScreenshots: [] };
  }

  const nextMap = { ...map };
  if (nextList.length > 0) {
    nextMap[workspaceKey] = nextList;
  } else {
    delete nextMap[workspaceKey];
  }
  return { nextMap, removedScreenshots };
}

export function reduceRemoveGroups(
  map: Readonly<Record<string, readonly DraftWebAnnotationGroup[]>>,
  workspaceKey: string,
  predicate: (group: DraftWebAnnotationGroup) => boolean,
): {
  readonly nextMap: Record<string, readonly DraftWebAnnotationGroup[]>;
  readonly removedScreenshots: DraftWebScreenshot[];
} {
  const list = map[workspaceKey];
  if (!list || list.length === 0) {
    return { nextMap: { ...map }, removedScreenshots: [] };
  }

  const removedScreenshots: DraftWebScreenshot[] = [];
  const kept: DraftWebAnnotationGroup[] = [];
  for (const group of list) {
    if (predicate(group)) {
      if (group.screenshot) removedScreenshots.push(group.screenshot);
    } else {
      kept.push(group);
    }
  }

  if (kept.length === list.length) {
    return { nextMap: { ...map }, removedScreenshots: [] };
  }

  const nextMap = { ...map };
  if (kept.length > 0) {
    nextMap[workspaceKey] = kept;
  } else {
    delete nextMap[workspaceKey];
  }
  return { nextMap, removedScreenshots };
}

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createWebAnnotationStoreSlice(
  set: StoreSet,
  get: StoreGet,
): WebAnnotationStoreSlice {
  return {
    webAnnotationsByWorkspace: {},

    addWebAnnotationComment: (input) => {
      const res = reduceAddWebAnnotationComment(get().webAnnotationsByWorkspace, input);
      revokeDraftWebScreenshot(res.unusedScreenshot);
      set({ webAnnotationsByWorkspace: res.nextMap });
      return res.group;
    },

    deleteWebAnnotationComment: (workspaceKey, groupId, commentId) => {
      const res = reduceDeleteWebAnnotationComment(
        get().webAnnotationsByWorkspace,
        workspaceKey,
        groupId,
        commentId,
      );
      for (const shot of res.removedScreenshots) revokeDraftWebScreenshot(shot);
      set({ webAnnotationsByWorkspace: res.nextMap });
    },

    clearSourceWebAnnotations: (workspaceKey, sourceKey) => {
      const res = reduceRemoveGroups(
        get().webAnnotationsByWorkspace,
        workspaceKey,
        (g) => g.source.sourceKey === sourceKey,
      );
      for (const shot of res.removedScreenshots) revokeDraftWebScreenshot(shot);
      set({ webAnnotationsByWorkspace: res.nextMap });
    },

    consumeSubmittedWebAnnotations: (workspaceKey, groupIds) => {
      if (groupIds.length === 0) return;
      const idSet = new Set(groupIds);
      const res = reduceRemoveGroups(get().webAnnotationsByWorkspace, workspaceKey, (g) =>
        idSet.has(g.id),
      );
      for (const shot of res.removedScreenshots) revokeDraftWebScreenshot(shot);
      set({ webAnnotationsByWorkspace: res.nextMap });
    },

    clearWorkspaceWebAnnotations: (workspaceKey) => {
      const res = reduceRemoveGroups(get().webAnnotationsByWorkspace, workspaceKey, () => true);
      for (const shot of res.removedScreenshots) revokeDraftWebScreenshot(shot);
      set({ webAnnotationsByWorkspace: res.nextMap });
    },
  };
}
