import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeBundleRelativePath,
  isAllowedThumbnailRequestUrl,
  resolveHtmlThumbnailBackgroundColor,
  validateHtmlSnapshotPath,
} from '../htmlThumbnailRenderer';

test('validateHtmlSnapshotPath accepts absolute paths and rejects empty or relative paths', () => {
  assert.equal(validateHtmlSnapshotPath('/tmp/demo/index.html'), '/tmp/demo/index.html');
  assert.equal(validateHtmlSnapshotPath('  /tmp/demo/a.html  '), '/tmp/demo/a.html');
  assert.throws(() => validateHtmlSnapshotPath(''));
  assert.throws(() => validateHtmlSnapshotPath('   '));
  assert.throws(() => validateHtmlSnapshotPath('relative/path.html'));
});

test('resolveHtmlThumbnailBackgroundColor returns popover colors for light and dark themes', () => {
  assert.equal(resolveHtmlThumbnailBackgroundColor('light'), '#ffffff');
  assert.equal(resolveHtmlThumbnailBackgroundColor('dark'), '#262638');
});

test('isAllowedThumbnailRequestUrl allows only loopback job URL, inline/blob, about:blank, and https', () => {
  const origin = 'http://127.0.0.1:54321';
  assert.equal(isAllowedThumbnailRequestUrl('about:blank', origin), true);
  assert.equal(isAllowedThumbnailRequestUrl(`${origin}/abc123`, origin), true);
  assert.equal(isAllowedThumbnailRequestUrl('data:image/png;base64,AAAA', origin), true);
  assert.equal(isAllowedThumbnailRequestUrl('blob:null/1234', origin), true);
  assert.equal(isAllowedThumbnailRequestUrl('https://fonts.googleapis.com/css2', origin), true);

  assert.equal(isAllowedThumbnailRequestUrl('file:///etc/passwd', origin), false);
  assert.equal(isAllowedThumbnailRequestUrl('http://127.0.0.1:41931/api/bootstrap', origin), false);
  assert.equal(isAllowedThumbnailRequestUrl(`${origin}0/abc`, origin), false);
  assert.equal(isAllowedThumbnailRequestUrl('http://example.com/script.js', origin), false);
  assert.equal(isAllowedThumbnailRequestUrl('ws://127.0.0.1:41931/ws', origin), false);
  assert.equal(isAllowedThumbnailRequestUrl('not a url', origin), false);
});

test('decodeBundleRelativePath normalizes clean paths and blocks traversal or malformed segments', () => {
  assert.equal(decodeBundleRelativePath('index.html'), 'index.html');
  assert.equal(decodeBundleRelativePath('/assets/style.css'), 'assets/style.css');
  assert.equal(decodeBundleRelativePath('assets/my%20font.woff2'), 'assets/my font.woff2');
  assert.equal(decodeBundleRelativePath('../secret.txt'), null);
  assert.equal(decodeBundleRelativePath('assets/../../etc/passwd'), null);
  assert.equal(decodeBundleRelativePath('assets\\file.js'), null);
  assert.equal(decodeBundleRelativePath('assets/./file.js'), null);
  assert.equal(decodeBundleRelativePath('assets//file.js'), null);
  assert.equal(decodeBundleRelativePath('assets/%00.js'), null);
  assert.equal(decodeBundleRelativePath('%E0%A4%A'), null);
  assert.equal(decodeBundleRelativePath('/'), null);
});
