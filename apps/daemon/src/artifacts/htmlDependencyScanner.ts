import path from 'node:path';

export type HtmlAssetKind = 'html' | 'css' | 'js' | 'other';

export interface ScannedRelativeRef {
  readonly rawSpecifier: string;
  readonly normalizedRelPath: string;
  readonly kindHint: HtmlAssetKind;
}

const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+\-.]*:/;
const HTML_EXTERNAL_BASE_RE = /^(?:https?:)?\/\//i;
const SRC_TAGS = new Set(['img', 'script', 'video', 'audio', 'source', 'iframe', 'embed', 'track']);
const SRCSET_TAGS = new Set(['img', 'source']);
const MODULE_HINT_RE = /\b(?:import|export)\b/;

function inferAssetKind(relPath: string): HtmlAssetKind {
  const ext = path.posix.extname(relPath).toLowerCase();
  if (ext === '.css') return 'css';
  if (ext === '.js' || ext === '.mjs') return 'js';
  if (ext === '.html' || ext === '.htm') return 'html';
  return 'other';
}

function normalizeRelativeSpecifier(raw: string): ScannedRelativeRef | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.startsWith('/')) {
    return null;
  }
  if (EXPLICIT_SCHEME_RE.test(trimmed) || trimmed.includes('${') || trimmed.includes('\\')) {
    return null;
  }
  const stripped = trimmed.replace(/[?#].*$/, '');
  if (!stripped) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }
  return {
    rawSpecifier: trimmed,
    normalizedRelPath: decoded,
    kindHint: inferAssetKind(decoded),
  };
}

function pushUnique(out: ScannedRelativeRef[], seen: Set<string>, raw: string, requireDotPrefix = false): void {
  const trimmed = raw.trim();
  if (requireDotPrefix && !trimmed.startsWith('./') && !trimmed.startsWith('../')) {
    return;
  }
  const ref = normalizeRelativeSpecifier(trimmed);
  if (!ref || seen.has(ref.normalizedRelPath)) return;
  seen.add(ref.normalizedRelPath);
  out.push(ref);
}

function parseSrcsetCandidates(srcset: string): string[] {
  const urls: string[] = [];
  let i = 0;
  while (i < srcset.length) {
    while (i < srcset.length && /[\s,]/.test(srcset[i]!)) i += 1;
    if (i >= srcset.length) break;
    const start = i;
    while (i < srcset.length && !/\s/.test(srcset[i]!)) {
      if (srcset[i] === ',' && !srcset.slice(start, i).toLowerCase().startsWith('data:')) {
        break;
      }
      i += 1;
    }
    const candidate = srcset.slice(start, i).replace(/,+$/, '');
    if (candidate && !candidate.toLowerCase().startsWith('data:')) {
      urls.push(candidate);
    }
    while (i < srcset.length && srcset[i] !== ',') i += 1;
    if (i < srcset.length && srcset[i] === ',') i += 1;
  }
  return urls;
}

function stripCssComments(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) break;
      out += ' ';
      i = end + 2;
      continue;
    }
    out += css[i];
    i += 1;
  }
  return out;
}

export function scanCssDependencies(css: string): ScannedRelativeRef[] {
  const clean = stripCssComments(css);
  const refs: ScannedRelativeRef[] = [];
  const seen = new Set<string>();

  const urlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s'"]+))\s*\)/gi;
  for (const match of clean.matchAll(urlRe)) {
    pushUnique(refs, seen, match[1] ?? match[2] ?? match[3] ?? '');
  }

  const importRe = /@import\s+(?:"([^"]+)"|'([^']+)')/gi;
  for (const match of clean.matchAll(importRe)) {
    pushUnique(refs, seen, match[1] ?? match[2] ?? '');
  }

  return refs;
}

function skipWhitespaceAndComments(src: string, start: number): number {
  let i = start;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      if (nl === -1) return src.length;
      i = nl + 1;
    } else if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return src.length;
      i = end + 2;
    } else {
      break;
    }
  }
  return i;
}

function readJsStringLiteral(src: string, start: number): { readonly value: string; readonly end: number } | null {
  const quote = src[start];
  if (quote !== '"' && quote !== "'") return null;
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (src[i] === quote) {
      return { value: src.slice(start + 1, i), end: i + 1 };
    }
    if (src[i] === '\n') return null;
    i += 1;
  }
  return null;
}

export function scanJsDependencies(js: string): ScannedRelativeRef[] {
  const refs: ScannedRelativeRef[] = [];
  const seen = new Set<string>();
  let i = 0;

  while (i < js.length) {
    const ch = js[i]!;
    if (ch === '/' && js[i + 1] === '/') {
      const nl = js.indexOf('\n', i + 2);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && js[i + 1] === '*') {
      const end = js.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < js.length) {
        if (js[i] === '\\' && i + 1 < js.length) {
          i += 2;
          continue;
        }
        if (js[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      const prev = js[i - 1];
      const wordStart = i;
      while (i < js.length && /[a-zA-Z\d_$]/.test(js[i]!)) i += 1;
      if (prev === '.') continue;
      const word = js.slice(wordStart, i);
      if (word === 'from') {
        const after = skipWhitespaceAndComments(js, i);
        const lit = readJsStringLiteral(js, after);
        if (lit) {
          pushUnique(refs, seen, lit.value, true);
          i = lit.end;
        }
      } else if (word === 'import') {
        const after = skipWhitespaceAndComments(js, i);
        if (js[after] === '(') {
          const argStart = skipWhitespaceAndComments(js, after + 1);
          const lit = readJsStringLiteral(js, argStart);
          if (lit) {
            const closeParen = skipWhitespaceAndComments(js, lit.end);
            if (js[closeParen] === ')') {
              pushUnique(refs, seen, lit.value, true);
              i = closeParen + 1;
            }
          }
        } else {
          const lit = readJsStringLiteral(js, after);
          if (lit) {
            pushUnique(refs, seen, lit.value, true);
            i = lit.end;
          }
        }
      }
      continue;
    }
    i += 1;
  }

  return refs;
}

function readTagAttributes(rawAttrs: string): Array<{ readonly name: string; readonly value: string }> {
  const attrs: Array<{ readonly name: string; readonly value: string }> = [];
  let i = 0;
  while (i < rawAttrs.length) {
    while (i < rawAttrs.length && /[\s/]/.test(rawAttrs[i]!)) i += 1;
    if (i >= rawAttrs.length) break;
    const nameStart = i;
    while (i < rawAttrs.length && /[^\s=/>]/.test(rawAttrs[i]!)) i += 1;
    const name = rawAttrs.slice(nameStart, i).toLowerCase();
    while (i < rawAttrs.length && /\s/.test(rawAttrs[i]!)) i += 1;
    if (rawAttrs[i] !== '=') continue;
    i += 1;
    while (i < rawAttrs.length && /\s/.test(rawAttrs[i]!)) i += 1;
    let value = '';
    const quote = rawAttrs[i];
    if (quote === '"' || quote === "'") {
      i += 1;
      const valStart = i;
      const closeIdx = rawAttrs.indexOf(quote, i);
      if (closeIdx === -1) {
        value = rawAttrs.slice(valStart);
        i = rawAttrs.length;
      } else {
        value = rawAttrs.slice(valStart, closeIdx);
        i = closeIdx + 1;
      }
    } else {
      const valStart = i;
      while (i < rawAttrs.length && !/[\s>]/.test(rawAttrs[i]!)) i += 1;
      value = rawAttrs.slice(valStart, i);
    }
    if (name) {
      attrs.push({ name, value });
    }
  }
  return attrs;
}

function findTagEnd(html: string, start: number): number {
  let i = start;
  while (i < html.length) {
    const ch = html[i]!;
    if (ch === '"' || ch === "'") {
      const closeIdx = html.indexOf(ch, i + 1);
      if (closeIdx === -1) return html.length;
      i = closeIdx + 1;
      continue;
    }
    if (ch === '>') return i;
    i += 1;
  }
  return html.length;
}

function findClosingRawTag(html: string, fromIdx: number, tagName: string): number {
  const lower = html.toLowerCase();
  const needle = `</${tagName}`;
  let idx = fromIdx;
  while (idx < html.length) {
    const hit = lower.indexOf(needle, idx);
    if (hit === -1) return -1;
    const after = html[hit + needle.length];
    if (!after || /[\s>/]/.test(after)) {
      return hit;
    }
    idx = hit + needle.length;
  }
  return -1;
}

/**
 * Linear-time static scanner extracting local relative asset references from HTML, inline CSS,
 * and module/inline script bodies. Returns [] when an external `<base href>` overrides relative resolution.
 */
export function scanHtmlDependencies(html: string): ScannedRelativeRef[] {
  const refs: ScannedRelativeRef[] = [];
  const seen = new Set<string>();
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;

    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4);
      if (commentEnd === -1) break;
      i = commentEnd + 3;
      continue;
    }

    const chAfter = html[lt + 1];
    if (!chAfter || !/[a-zA-Z]/.test(chAfter)) {
      i = lt + 1;
      continue;
    }

    let nameEnd = lt + 1;
    while (nameEnd < html.length && /[a-zA-Z\d:-]/.test(html[nameEnd]!)) nameEnd += 1;
    const tagName = html.slice(lt + 1, nameEnd).toLowerCase();
    const gt = findTagEnd(html, nameEnd);
    const rawAttrs = html.slice(nameEnd, gt);
    const attrs = readTagAttributes(rawAttrs);

    if (tagName === 'base') {
      const hrefAttr = attrs.find((a) => a.name === 'href')?.value.trim();
      if (hrefAttr && HTML_EXTERNAL_BASE_RE.test(hrefAttr)) {
        return [];
      }
    }

    for (const attr of attrs) {
      if (attr.name === 'style') {
        for (const cssRef of scanCssDependencies(attr.value)) {
          if (!seen.has(cssRef.normalizedRelPath)) {
            seen.add(cssRef.normalizedRelPath);
            refs.push(cssRef);
          }
        }
      } else if (attr.name === 'src' && SRC_TAGS.has(tagName)) {
        pushUnique(refs, seen, attr.value);
      } else if (attr.name === 'href' && tagName === 'link') {
        pushUnique(refs, seen, attr.value);
      } else if (attr.name === 'poster' && tagName === 'video') {
        pushUnique(refs, seen, attr.value);
      } else if (attr.name === 'srcset' && SRCSET_TAGS.has(tagName)) {
        for (const candidate of parseSrcsetCandidates(attr.value)) {
          pushUnique(refs, seen, candidate);
        }
      }
    }

    i = gt + 1;

    if (tagName === 'style' || tagName === 'script') {
      const isSelfClosing = rawAttrs.trimEnd().endsWith('/');
      if (isSelfClosing) continue;
      const closeStart = findClosingRawTag(html, i, tagName);
      if (closeStart === -1) break;
      const body = html.slice(i, closeStart);
      if (tagName === 'style') {
        for (const cssRef of scanCssDependencies(body)) {
          if (!seen.has(cssRef.normalizedRelPath)) {
            seen.add(cssRef.normalizedRelPath);
            refs.push(cssRef);
          }
        }
      } else {
        const typeVal = attrs.find((a) => a.name === 'type')?.value.trim().toLowerCase() ?? '';
        if (typeVal === 'module' || MODULE_HINT_RE.test(body)) {
          for (const jsRef of scanJsDependencies(body)) {
            if (!seen.has(jsRef.normalizedRelPath)) {
              seen.add(jsRef.normalizedRelPath);
              refs.push(jsRef);
            }
          }
        }
      }
      const closeEnd = html.indexOf('>', closeStart);
      i = closeEnd === -1 ? html.length : closeEnd + 1;
    }
  }

  return refs;
}
