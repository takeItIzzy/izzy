import { useRef, useState } from 'react';
import type { ButlerMemory } from '@izzy/shared';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export interface ButlerMemoryPanelProps {
  readonly memories: readonly ButlerMemory[];
  readonly mobile?: boolean;
  readonly onAddMemory: (content: string) => void;
  readonly onUpdateMemory: (id: string, content: string) => void;
  readonly onRemoveMemory: (id: string) => void;
}

function formatMemoryAge(createdAt: number): string {
  const diffMs = Math.max(0, Date.now() - createdAt);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 2) return '刚刚';
  const now = new Date();
  const created = new Date(createdAt);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfCreated = new Date(
    created.getFullYear(),
    created.getMonth(),
    created.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfCreated) / 86_400_000);
  if (dayDiff <= 0) return '今天';
  if (dayDiff === 1) return '昨天';
  return `${dayDiff} 天前`;
}

export function ButlerMemoryPanel({
  memories,
  mobile = false,
  onAddMemory,
  onUpdateMemory,
  onRemoveMemory,
}: ButlerMemoryPanelProps) {
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const cancelEditRef = useRef(false);

  const hasDraft = draft.trim().length > 0;

  const handleAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAddMemory(trimmed);
    setDraft('');
  };

  const startEdit = (item: ButlerMemory) => {
    cancelEditRef.current = false;
    setEditingId(item.id);
    setEditDraft(item.content);
  };

  const commitEdit = () => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      return;
    }
    if (!editingId) return;
    const trimmed = editDraft.trim();
    const current = memories.find((item) => item.id === editingId);
    if (trimmed && current && trimmed !== current.content) {
      onUpdateMemory(editingId, trimmed);
    }
    setEditingId(null);
  };

  const cancelEdit = () => {
    cancelEditRef.current = true;
    setEditingId(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {memories.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 py-8 text-[12.5px] text-muted-foreground">
            暂无记忆
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {memories.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <li
                  key={item.id}
                  className={cn(
                    'group transition-colors',
                    !isEditing && 'hover:bg-accent/45',
                    mobile ? 'px-0.5 py-3' : 'px-4 py-3',
                  )}
                >
                  {isEditing ? (
                    <Textarea
                      autoFocus
                      rows={2}
                      aria-label="编辑记忆"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onBlur={commitEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          commitEdit();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelEdit();
                        }
                      }}
                      className="min-h-[60px] w-full resize-none rounded-lg border-border-strong bg-card px-2.5 py-2 text-[13px] leading-relaxed shadow-xs"
                    />
                  ) : (
                    <>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => startEdit(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            startEdit(item);
                          }
                        }}
                        className="block w-full cursor-text rounded-md text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <p className="text-[13px] leading-relaxed text-foreground text-pretty break-words">
                          {item.content}
                        </p>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground/80 tabular-nums select-none">
                          {formatMemoryAge(item.createdAt)}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="编辑记忆"
                            onClick={() => startEdit(item)}
                            className={cn(
                              'shrink-0 text-muted-foreground hover:text-foreground',
                              mobile
                                ? 'size-8 opacity-100'
                                : 'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                            )}
                          >
                            <Pencil className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="删除记忆"
                            onClick={() => onRemoveMemory(item.id)}
                            className={cn(
                              'shrink-0 text-muted-foreground hover:text-destructive',
                              mobile
                                ? 'size-8 opacity-100'
                                : 'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                            )}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <form
        className={cn('shrink-0 border-t border-border', mobile ? 'pt-2.5 pb-1' : 'p-3')}
        onSubmit={(e) => {
          e.preventDefault();
          handleAdd();
        }}
      >
        <div className="flex items-end gap-1.5 rounded-xl border border-border-strong bg-card px-2.5 py-1.5 shadow-xs transition-colors focus-within:border-primary/55">
          <Textarea
            aria-label="添加记忆"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                handleAdd();
              }
            }}
            placeholder="记下偏好或协作约定..."
            className={cn(
              'min-h-[30px] max-h-[104px] min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-1 leading-relaxed shadow-none focus-visible:border-transparent dark:bg-transparent',
              mobile ? 'text-[15px]' : 'text-[12.5px]',
            )}
          />
          <Button
            type="submit"
            size={mobile ? 'icon-sm' : 'icon-xs'}
            variant={hasDraft ? 'default' : 'ghost'}
            aria-label="新增记忆"
            disabled={!hasDraft}
            className={cn('mb-0.5 shrink-0 rounded-lg', !hasDraft && 'text-muted-foreground/60')}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
      </form>
    </div>
  );
}
