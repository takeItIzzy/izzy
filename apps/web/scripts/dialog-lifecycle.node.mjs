import assert from 'node:assert/strict';
import test from 'node:test';
import { dialogLifecycleIssues } from './dialog-lifecycle.mjs';

test('flags conditional && mounting around Dialog', () => {
  const bad = `
    export function Example({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
      return <div>{open && <Dialog open={open} onOpenChange={setOpen}><DialogContent /></Dialog>}</div>;
    }
  `;
  const issues = dialogLifecycleIssues(bad, 'Bad.tsx');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /<Dialog> is conditionally mounted/);
});

test('flags conditional ternary mounting around AlertDialog', () => {
  const bad = `
    export function Example({ item, onClose }: { item: { id: string } | null; onClose: () => void }) {
      return <div>{item ? <AlertDialog open onOpenChange={(o) => { if (!o) onClose(); }} /> : null}</div>;
    }
  `;
  const issues = dialogLifecycleIssues(bad, 'BadAlert.tsx');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /<AlertDialog> is conditionally mounted/);
});

test('allows always-mounted Dialog controlled via open prop', () => {
  const good = `
    export function Example({ item, onClose }: { item: { id: string } | null; onClose: () => void }) {
      return (
        <Dialog open={Boolean(item)} onOpenChange={(open) => { if (!open) onClose(); }}>
          <DialogContent>{item ? <span>{item.id}</span> : null}</DialogContent>
        </Dialog>
      );
    }
  `;
  const issues = dialogLifecycleIssues(good, 'Good.tsx');
  assert.deepEqual(issues, []);
});

test('allows always-mounted AlertDialog controlled via open prop', () => {
  const good = `
    export function Example({ open, onClose }: { open: boolean; onClose: () => void }) {
      return (
        <AlertDialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
          <AlertDialogContent />
        </AlertDialog>
      );
    }
  `;
  const issues = dialogLifecycleIssues(good, 'GoodAlert.tsx');
  assert.deepEqual(issues, []);
});
