import { z } from 'zod';

export const DirectoryKindSchema = z.enum(['git', 'dir']);
export type DirectoryKind = z.infer<typeof DirectoryKindSchema>;

export const WorkDirectorySchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  path: z.string().trim().min(1),
  kind: DirectoryKindSchema,
  repoRoot: z.string().optional(),
  defaultRef: z.string().optional(),
  collapsed: z.boolean(),
  createdAt: z.number().int().nonnegative(),
});
export type WorkDirectory = z.infer<typeof WorkDirectorySchema>;

export const WorkspaceKindSchema = z.enum(['git', 'dir', 'scratch']);
export type WorkspaceKind = z.infer<typeof WorkspaceKindSchema>;

export const WorkspaceStatusSchema = z.enum(['active', 'archived']);
export type WorkspaceStatus = z.infer<typeof WorkspaceStatusSchema>;

export const WorktreeStateSchema = z.enum(['none', 'active', 'cleaned', 'evicted']);
export type WorktreeState = z.infer<typeof WorktreeStateSchema>;

export const DirtyFileStatusSchema = z.enum([
  'modified',
  'added',
  'deleted',
  'renamed',
  'untracked',
]);
export type DirtyFileStatus = z.infer<typeof DirtyFileStatusSchema>;

export const DirtyFileEntrySchema = z.object({
  path: z.string().min(1),
  status: DirtyFileStatusSchema,
});
export type DirtyFileEntry = z.infer<typeof DirtyFileEntrySchema>;

export const WorktreeDirtySummarySchema = z.object({
  isDirty: z.boolean(),
  dirtyFiles: z.array(DirtyFileEntrySchema),
  unreferencedCommits: z.number().int().nonnegative(),
  headCommitSha: z.string().optional(),
});
export type WorktreeDirtySummary = z.infer<typeof WorktreeDirtySummarySchema>;

export const WorkspaceSchema = z.object({
  id: z.string().trim().min(1),
  directoryId: z.string().trim().min(1).nullable(),
  primarySessionId: z.string().trim().min(1),
  activeSessionId: z.string().trim().min(1).nullable(),
  title: z.string().trim().min(1),
  kind: WorkspaceKindSchema,
  status: WorkspaceStatusSchema,
  sourcePath: z.string().trim().min(1),
  repoRoot: z.string().optional(),
  defaultRef: z.string().optional(),
  worktreePath: z.string().optional(),
  worktreeState: WorktreeStateSchema,
  headCommitSha: z.string().optional(),
  dirtyFilesCount: z.number().int().nonnegative(),
  unreferencedCommits: z.number().int().nonnegative(),
  lastUsedAt: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
  archivedAt: z.number().int().nonnegative().optional(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;
