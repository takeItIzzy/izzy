import { describe, expect, it } from 'vitest';
import { injectScriptIntoHtml } from '../htmlInject';

const TAG = '<script src="/preview/__izzy_annotator.js"></script>';

describe('injectScriptIntoHtml', () => {
  it('injects before trailing </body> without touching iframe srcdoc', () => {
    const html =
      '<!doctype html><html><body>' +
      '<iframe srcdoc="<html><body>inner</body></html>"></iframe>' +
      '</body></html>';
    const result = injectScriptIntoHtml(html, TAG);
    expect(result).toBe(
      '<!doctype html><html><body>' +
        '<iframe srcdoc="<html><body>inner</body></html>"></iframe>' +
        `${TAG}</body></html>`,
    );
  });

  it('ignores </body> inside script strings and HTML comments', () => {
    const html =
      '<html><body>' +
      '<script>const s = "</body>";</script>' +
      '<!-- </body> -->' +
      '</BODY  > <!-- trailing --> </HTML>  ';
    const result = injectScriptIntoHtml(html, TAG);
    expect(result).toBe(
      '<html><body>' +
        '<script>const s = "</body>";</script>' +
        '<!-- </body> -->' +
        `${TAG}</BODY  > <!-- trailing --> </HTML>  `,
    );
  });

  it('injects before trailing </html> or appends when closing </body> is omitted', () => {
    const withHtmlOnly =
      '<html><iframe srcdoc="<html><body>inner</body></html>"></iframe></html>';
    expect(injectScriptIntoHtml(withHtmlOnly, TAG)).toBe(
      `<html><iframe srcdoc="<html><body>inner</body></html>"></iframe>${TAG}</html>`,
    );

    const withoutClosers =
      '<main><iframe srcdoc="<html><body>inner</body></html>"></iframe></main>';
    expect(injectScriptIntoHtml(withoutClosers, TAG)).toBe(`${withoutClosers}\n${TAG}`);
  });
});
