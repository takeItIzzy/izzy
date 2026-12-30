import { useState } from 'react';
import { Calendar as CalendarIcon, X } from 'lucide-react';
import { zhCN } from 'react-day-picker/locale';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

function parseLocalIsoDate(iso: string | null): Date | undefined {
  if (!iso) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return undefined;
  }
  return date;
}

function formatLocalIsoDate(date: Date): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface DatePickerButtonProps {
  readonly value: string | null;
  readonly onChange: (nextIsoDate: string | null) => void;
  readonly size?: 'sm' | 'default';
  readonly align?: 'start' | 'center' | 'end';
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly clearAriaLabel?: string;
  readonly className?: string;
}

/**
 * Shared Popover + shadcn Calendar date picker storing local wall-clock `YYYY-MM-DD` strings.
 */
export function DatePickerButton({
  value,
  onChange,
  size = 'default',
  align = 'start',
  placeholder = '选择日期',
  ariaLabel,
  clearAriaLabel = '清除日期',
  className,
}: DatePickerButtonProps) {
  const [open, setOpen] = useState(false);
  const selectedDate = parseLocalIsoDate(value);

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size={size === 'sm' ? 'xs' : 'sm'}
            aria-label={ariaLabel}
            className={cn(
              'justify-start gap-2 rounded-lg border-input bg-card font-normal hover:border-border-strong hover:bg-card',
              size === 'sm'
                ? 'h-7 min-w-[128px] px-2.5 text-xs'
                : 'h-8 min-w-[140px] px-2.5 text-[13px]',
              value ? 'font-mono text-foreground' : 'text-muted-foreground',
            )}
          >
            <CalendarIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span>{value ?? placeholder}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-auto p-0">
          <Calendar
            mode="single"
            locale={zhCN}
            selected={selectedDate}
            defaultMonth={selectedDate}
            onSelect={(date) => {
              onChange(date ? formatLocalIsoDate(date) : null);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>

      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={clearAriaLabel}
          onClick={() => onChange(null)}
          className={cn(
            'shrink-0 text-muted-foreground hover:text-foreground',
            size === 'sm' ? 'size-6' : 'size-7',
          )}
        >
          <X className="size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}
