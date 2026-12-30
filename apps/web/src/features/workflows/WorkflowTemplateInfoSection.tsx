import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, LogOut, Plus, Trash2, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { WorkflowTemplate } from '@/store/workflowStoreTypes';
import { findReferencingTemplates } from './workflowTemplateHierarchy';

export interface WorkflowTemplateInfoSectionProps {
  readonly template: WorkflowTemplate;
  readonly templatesById: Readonly<Record<string, WorkflowTemplate>>;
  readonly onUpdateMeta: (
    templateId: string,
    patch: { readonly name?: string; readonly description?: string },
  ) => Promise<void>;
  readonly onAddExit: () => void;
  readonly onUpdateExit: (exitId: string, label: string) => void;
  readonly onDeleteExit: (exitId: string) => void;
  readonly onOpenTemplate: (templateId: string) => void;
}

export function WorkflowTemplateInfoSection({
  template,
  templatesById,
  onUpdateMeta,
  onAddExit,
  onUpdateExit,
  onDeleteExit,
  onOpenTemplate,
}: WorkflowTemplateInfoSectionProps) {
  const [prevTemplateId, setPrevTemplateId] = useState(template.id);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [exitDrafts, setExitDrafts] = useState<Record<string, string>>({});
  const nameInputRef = useRef<HTMLTextAreaElement>(null);

  if (template.id !== prevTemplateId) {
    setPrevTemplateId(template.id);
    setEditingName(false);
    setEditingDesc(false);
    setExitDrafts({});
  }

  useEffect(() => {
    if (editingName && nameInputRef.current) {
      nameInputRef.current.focus();
      nameInputRef.current.select();
    }
  }, [editingName, template.id]);

  const commitName = () => {
    const next = nameDraft.trim();
    if (next && next !== template.name) {
      void onUpdateMeta(template.id, { name: next });
    }
    setEditingName(false);
  };

  const commitDesc = () => {
    if (descDraft !== template.description) {
      void onUpdateMeta(template.id, { description: descDraft });
    }
    setEditingDesc(false);
  };

  const exits = template.graph.exits ?? [];
  const refs = findReferencingTemplates(templatesById, template.id);

  return (
    <div data-inspector-template-info className="flex flex-col">
      <div className="border-b border-border px-4 py-3">
        {editingName ? (
          <Textarea
            ref={nameInputRef}
            data-inspector-template-name-input
            aria-label="模板名称"
            rows={1}
            maxLength={80}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value.replace(/[\r\n]+/g, ' '))}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitName();
              } else if (e.key === 'Escape') {
                setEditingName(false);
              }
            }}
            className="min-h-9 resize-none px-2.5 py-1.5 text-[15px] leading-snug font-semibold"
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-inspector-template-name-trigger
            onClick={() => {
              setNameDraft(template.name);
              setEditingName(true);
            }}
            className="h-auto w-full justify-start rounded-lg px-1.5 py-1 text-left whitespace-normal hover:bg-accent"
          >
            <h2 className="text-[15px] leading-snug font-semibold text-foreground break-words">
              {template.name || '未命名工作流'}
            </h2>
          </Button>
        )}
      </div>

      <section className="flex flex-col gap-1.5 border-b border-border px-4 py-3">
        <span className="text-[11.5px] font-medium text-muted-foreground">描述</span>
        {editingDesc ? (
          <Textarea
            autoFocus
            data-inspector-template-desc-input
            aria-label="模板描述"
            maxLength={400}
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            onBlur={commitDesc}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                commitDesc();
              } else if (e.key === 'Escape') {
                setEditingDesc(false);
              }
            }}
            className="min-h-[96px] text-[12.5px] leading-relaxed"
          />
        ) : (
          <div
            role="button"
            tabIndex={0}
            data-inspector-template-desc-trigger
            onClick={() => {
              setDescDraft(template.description);
              setEditingDesc(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDescDraft(template.description);
                setEditingDesc(true);
              }
            }}
            className="min-h-[44px] cursor-text rounded-lg px-1.5 py-1 text-[12.5px] leading-relaxed text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {template.description.trim() ? (
              <span className="whitespace-pre-wrap break-words">{template.description}</span>
            ) : (
              <span className="text-[12px] text-muted-foreground">添加描述...</span>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">命名出口</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-inspector-add-exit
            onClick={onAddExit}
            className="-mr-1.5 h-6 gap-1 rounded-md px-1.5 text-[11.5px] text-workflow-text hover:bg-workflow-soft hover:text-workflow-text"
          >
            <Plus className="size-3" />
            <span>添加出口</span>
          </Button>
        </div>

        {exits.length > 0 ? (
          <div className="flex flex-col gap-1">
            {exits.map((ex) => {
              const boundRefs = findReferencingTemplates(templatesById, template.id, ex.id);
              const draft = exitDrafts[ex.id] ?? ex.label;
              const commitExit = () => {
                const trimmed = draft.trim();
                if (trimmed && trimmed !== ex.label) {
                  onUpdateExit(ex.id, trimmed);
                }
                setExitDrafts((prev) => {
                  const next = { ...prev };
                  delete next[ex.id];
                  return next;
                });
              };
              return (
                <div
                  key={ex.id}
                  data-inspector-exit-row={ex.id}
                  className="flex items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/45 px-2 py-1"
                >
                  <LogOut className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
                  <Input
                    aria-label={`出口名称 ${ex.id}`}
                    value={draft}
                    maxLength={40}
                    onChange={(e) =>
                      setExitDrafts((prev) => ({ ...prev, [ex.id]: e.target.value }))
                    }
                    onBlur={commitExit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.currentTarget.blur();
                      }
                    }}
                    className="h-6 min-w-0 flex-1 border-transparent bg-transparent px-1 text-[12px] font-medium shadow-none focus-visible:border-border-strong focus-visible:bg-card"
                  />
                  {boundRefs.length > 0 ? (
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {boundRefs.length}
                    </span>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    data-inspector-delete-exit={ex.id}
                    aria-label={`删除出口 ${ex.label}`}
                    onClick={() => onDeleteExit(ex.id)}
                    className="size-6 shrink-0 text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="text-[12px] text-muted-foreground">默认单出口</span>
        )}
      </section>

      <section className="flex flex-col gap-1.5 px-4 py-3">
        <span className="text-[11.5px] font-medium text-muted-foreground">被引用</span>
        {refs.length > 0 ? (
          <div className="flex flex-col gap-1">
            {refs.map((refTpl) => (
              <Button
                key={refTpl.id}
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => onOpenTemplate(refTpl.id)}
                className="h-8 w-full justify-between rounded-lg px-2 text-left text-[12px] font-normal text-foreground hover:bg-accent"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Workflow className="size-3.5 shrink-0 text-workflow-text" />
                  <span className="truncate">{refTpl.name}</span>
                </span>
                <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
              </Button>
            ))}
          </div>
        ) : (
          <span className="text-[12px] text-muted-foreground">顶层模板</span>
        )}
      </section>
    </div>
  );
}
