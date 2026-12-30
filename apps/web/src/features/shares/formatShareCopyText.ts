import type { ShareMeta } from '@izzy/shared';

function formatShortExpiry(ts: number): string {
  const date = new Date(ts);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export function formatShareCopyText(
  share: Pick<ShareMeta, 'title' | 'shareUrl' | 'passcode' | 'expiresAt'>,
): string {
  const title = share.title.trim() || '预览页';
  const lines = [`👋 刚做好一版「${title}」，快来戳两下提点意见！`, `🔗 ${share.shareUrl}`];
  const passcode = share.passcode?.trim() || null;
  const expiry = share.expiresAt ? formatShortExpiry(share.expiresAt) : null;

  if (passcode && expiry) {
    lines.push(`🔑 口令：${passcode} · ${expiry} 前有效`);
  } else if (passcode) {
    lines.push(`🔑 口令：${passcode}`);
  } else if (expiry) {
    lines.push(`⏳ ${expiry} 前有效`);
  }

  return lines.join('\n');
}
