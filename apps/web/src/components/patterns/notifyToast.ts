import { toast } from 'sonner';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

/**
 * Single authorized product toast facade wrapping Sonner.
 */
export function notifyToast(tone: ToastTone, message: string): void {
  switch (tone) {
    case 'info':
      toast.info(message);
      return;
    case 'success':
      toast.success(message);
      return;
    case 'warning':
      toast.warning(message);
      return;
    case 'error':
      toast.error(message);
      return;
  }
}
