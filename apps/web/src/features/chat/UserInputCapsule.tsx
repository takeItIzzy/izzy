import { useState } from 'react';
import {
  formatUserInputCapsuleSummary,
  formatUserInputQuestionValues,
  type UserInputTurnItem,
} from '@izzy/shared';
import { AlertTriangle, Check, ChevronDown, ChevronRight, SkipForward } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

export function UserInputCapsule({
  item,
  nested = false,
}: {
  readonly item: UserInputTurnItem;
  readonly nested?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = formatUserInputCapsuleSummary(item);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'overflow-hidden border border-border bg-card',
        nested ? 'rounded-lg' : 'my-1 rounded-xl shadow-card',
      )}
    >
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-auto w-full justify-between gap-2 rounded-none border-0 px-3 py-2 text-left text-[11.5px] font-medium text-secondary-foreground hover:bg-accent hover:text-foreground active:translate-y-0"
        >
          <span className="flex min-w-0 items-center gap-2">
            {item.status === 'answered' ? (
              <Check className="size-3.5 shrink-0 text-primary" />
            ) : item.status === 'interrupted' ? (
              <AlertTriangle className="size-3.5 shrink-0 text-warning" />
            ) : (
              <SkipForward className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate font-medium">{summary}</span>
          </span>
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
        </Button>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="flex flex-col gap-2.5 border-t border-border bg-background/70 px-3 py-2.5 text-[12px]">
          {item.questions.map((question) => {
            const resolved = formatUserInputQuestionValues(question, item.answers[question.id]);
            return (
              <div key={question.id} className="flex flex-col gap-1">
                <span className="font-medium text-foreground">{question.question}</span>
                {resolved.labels.length > 0 ? (
                  <div className="flex flex-col gap-1 pl-0.5">
                    {resolved.labels.map((label, idx) => (
                      <div
                        key={`${question.id}-${idx}`}
                        className="flex items-start gap-1.5 text-secondary-foreground"
                      >
                        <Check className="mt-0.5 size-3 shrink-0 text-primary" />
                        <span className="whitespace-pre-wrap">{label}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-[11.5px] text-muted-foreground">—</span>
                )}
              </div>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
