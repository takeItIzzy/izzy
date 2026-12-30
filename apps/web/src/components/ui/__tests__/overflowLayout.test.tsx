import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('radix-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('radix-ui')>();
  const PassthroughPortal = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    ...actual,
    Dialog: { ...actual.Dialog, Portal: PassthroughPortal },
    AlertDialog: { ...actual.AlertDialog, Portal: PassthroughPortal },
  };
});

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectTrigger, SelectValue } from '@/components/ui/select';

describe('UI primitive overflow and grid track bounds', () => {
  it('constrains DialogContent grid tracks and direct children', () => {
    const html = renderToStaticMarkup(
      <Dialog open>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>标题</DialogTitle>
            <DialogDescription>描述文本</DialogDescription>
          </DialogHeader>
          <DialogFooter>footer</DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const contentClass = html.match(/data-slot="dialog-content"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(contentClass).toContain('grid-cols-1');
    expect(contentClass).toContain('*:min-w-0');
    expect(contentClass).toContain('sm:max-w-[440px]');

    const headerClass = html.match(/data-slot="dialog-header"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(headerClass).toContain('min-w-0');

    const titleClass = html.match(/data-slot="dialog-title"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(titleClass).toContain('min-w-0');
    expect(titleClass).toContain('leading-6');
    expect(titleClass).toContain('break-words');

    const closeClass = html.match(/data-slot="dialog-close"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(closeClass).toContain('top-3.5');
    expect(closeClass).toContain('right-3');

    const descClass = html.match(/data-slot="dialog-description"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(descClass).toContain('min-w-0');
    expect(descClass).toContain('break-words');

    const customCloseHtml = renderToStaticMarkup(
      <Dialog open>
        <DialogContent closeButtonClassName="top-5 right-5">
          <DialogHeader>
            <DialogTitle>自定义关闭按钮</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    const customCloseClass =
      customCloseHtml.match(/data-slot="dialog-close"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(customCloseClass).toContain('top-5');
    expect(customCloseClass).toContain('right-5');
  });

  it('constrains AlertDialogContent and preserves 2-column media header layout', () => {
    const html = renderToStaticMarkup(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>!</AlertDialogMedia>
            <AlertDialogTitle>警告标题</AlertDialogTitle>
            <AlertDialogDescription>警告描述</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>footer</AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );

    const contentClass =
      html.match(/data-slot="alert-dialog-content"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(contentClass).toContain('grid-cols-1');
    expect(contentClass).toContain('*:min-w-0');

    const headerClass =
      html.match(/data-slot="alert-dialog-header"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(headerClass).toContain('grid-cols-1');
    expect(headerClass).toContain('*:min-w-0');
    expect(headerClass).toContain('*:max-w-full');
    expect(headerClass).toContain(
      'sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-cols-[auto_minmax(0,1fr)]',
    );
  });

  it('uses non-conflicting single-line truncation classes on SelectTrigger', () => {
    const html = renderToStaticMarkup(
      <Select>
        <SelectTrigger className="w-full">
          <SelectValue placeholder="选择模板" />
        </SelectTrigger>
      </Select>,
    );

    const triggerClass = html.match(/data-slot="select-trigger"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(triggerClass).toContain('min-w-0');
    expect(triggerClass).toContain('max-w-full');
    expect(triggerClass).toContain('overflow-hidden');
    expect(triggerClass).toContain('*:data-[slot=select-value]:truncate');
    expect(triggerClass).toContain('*:data-[slot=select-value]:min-w-0');
    expect(triggerClass).not.toContain('*:data-[slot=select-value]:line-clamp-1');
    expect(triggerClass).not.toContain('*:data-[slot=select-value]:flex');
  });

  it('constrains RadioGroup grid tracks to a single bounded column', () => {
    const html = renderToStaticMarkup(
      <RadioGroup defaultValue="a">
        <RadioGroupItem value="a" />
      </RadioGroup>,
    );

    const groupClass = html.match(/data-slot="radio-group"[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(groupClass).toContain('grid-cols-1');
  });
});
