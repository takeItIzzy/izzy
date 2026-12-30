function skipTrailingTrivia(html: string, end: number): number {
  let pos = end;
  while (pos > 0) {
    const ch = html.charCodeAt(pos - 1);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12) {
      pos -= 1;
      continue;
    }
    if (pos >= 7 && html.slice(pos - 3, pos) === '-->') {
      const commentStart = html.lastIndexOf('<!--', pos - 7);
      if (commentStart !== -1) {
        pos = commentStart;
        continue;
      }
    }
    break;
  }
  return pos;
}

function matchTrailingClosingTag(html: string, end: number, tagName: string): number {
  if (end < tagName.length + 3 || html.charCodeAt(end - 1) !== 62) {
    return -1;
  }
  let nameEnd = end - 1;
  while (nameEnd > 0) {
    const ch = html.charCodeAt(nameEnd - 1);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12) {
      nameEnd -= 1;
      continue;
    }
    break;
  }
  const nameStart = nameEnd - tagName.length;
  if (nameStart < 2) return -1;
  if (html.slice(nameStart, nameEnd).toLowerCase() !== tagName.toLowerCase()) {
    return -1;
  }
  if (html.slice(nameStart - 2, nameStart) !== '</') {
    return -1;
  }
  return nameStart - 2;
}

/**
 * Injects a `<script>` tag immediately before the document's trailing `</body>` (or `</html>`)
 * in linear time without matching closing tags embedded inside attributes, comments, or JS strings.
 */
export function injectScriptIntoHtml(html: string, scriptTag: string): string {
  const afterHtmlTrivia = skipTrailingTrivia(html, html.length);
  const htmlCloseIdx = matchTrailingClosingTag(html, afterHtmlTrivia, 'html');
  if (htmlCloseIdx !== -1) {
    const beforeHtmlClose = skipTrailingTrivia(html, htmlCloseIdx);
    const bodyCloseIdx = matchTrailingClosingTag(html, beforeHtmlClose, 'body');
    const insertIdx = bodyCloseIdx !== -1 ? bodyCloseIdx : htmlCloseIdx;
    return `${html.slice(0, insertIdx)}${scriptTag}${html.slice(insertIdx)}`;
  }

  const bodyCloseIdx = matchTrailingClosingTag(html, afterHtmlTrivia, 'body');
  if (bodyCloseIdx !== -1) {
    return `${html.slice(0, bodyCloseIdx)}${scriptTag}${html.slice(bodyCloseIdx)}`;
  }

  return `${html}\n${scriptTag}`;
}
