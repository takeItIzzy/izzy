import { describe, expect, it } from 'vitest';
import { formatShareCopyText } from '../formatShareCopyText';

describe('formatShareCopyText', () => {
  const expiresAt = new Date(2026, 11, 30, 13, 36).getTime();

  it('includes title, url, passcode, and expiry when all are present', () => {
    expect(
      formatShareCopyText({
        title: '网页元素标注 Review 演示页',
        shareUrl: 'https://s-75ahx3tayt.example.com/',
        passcode: '83jch2',
        expiresAt,
      }),
    ).toBe(
      '👋 刚做好一版「网页元素标注 Review 演示页」，快来戳两下提点意见！\n' +
        '🔗 https://s-75ahx3tayt.example.com/\n' +
        '🔑 口令：83jch2 · 12-30 13:36 前有效',
    );
  });

  it('omits expiry when expiresAt is null', () => {
    expect(
      formatShareCopyText({
        title: 'Demo',
        shareUrl: 'https://s-demo.example.com/',
        passcode: 'ab23cd',
        expiresAt: null,
      }),
    ).toBe(
      '👋 刚做好一版「Demo」，快来戳两下提点意见！\n' +
        '🔗 https://s-demo.example.com/\n' +
        '🔑 口令：ab23cd',
    );
  });

  it('shows standalone expiry line when passcode is absent', () => {
    expect(
      formatShareCopyText({
        title: 'Demo',
        shareUrl: 'https://s-demo.example.com/',
        passcode: null,
        expiresAt,
      }),
    ).toBe(
      '👋 刚做好一版「Demo」，快来戳两下提点意见！\n' +
        '🔗 https://s-demo.example.com/\n' +
        '⏳ 12-30 13:36 前有效',
    );
  });

  it('omits third line when neither passcode nor expiry is set', () => {
    expect(
      formatShareCopyText({
        title: '   ',
        shareUrl: 'https://s-demo.example.com/',
        expiresAt: null,
      }),
    ).toBe('👋 刚做好一版「预览页」，快来戳两下提点意见！\n' + '🔗 https://s-demo.example.com/');
  });
});
