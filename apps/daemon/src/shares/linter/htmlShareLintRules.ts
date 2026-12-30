import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ShareLintDiagnostic } from '@izzy/shared';
import { scanCssDependencies, scanHtmlDependencies, scanJsDependencies } from '../../artifacts/htmlDependencyScanner';
import { isStrictlyInside } from '../../artifacts/localPathPolicy';

const LOCAL_ABS_PATH_RE = /(?:file:\/\/\/|["'(](?:\/Users\/|\/home\/|[A-Za-z]:\\))/;
const HARDCODED_LOCALHOST_RE = /(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d{2,5})/i;
const UNCOMPILED_SCRIPT_SRC_RE = /<script[^>]+src\s*=\s*["']([^"']+\.(?:tsx?|jsx))(?:\?[^"']*)?["']/gi;
const IMPORTMAP_RE = /<script[^>]+type\s*=\s*["']importmap["']/i;
const BARE_ESM_IMPORT_RE = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']([@a-z][^"'./][^"']*)["']/g;
const SEMANTIC_DOM_TAG_RE = /<(?:button|a|input|select|textarea|h[1-6]|p|nav|main|section|article|header|footer|ul|ol|table|form)\b/gi;

function findLineNumber(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function scanTextForForbiddenUrls(
  text: string,
  fileLabel: string,
  errors: ShareLintDiagnostic[],
): void {
  const absMatch = LOCAL_ABS_PATH_RE.exec(text);
  if (absMatch) {
    errors.push({
      code: 'SHARE_HTML_LOCAL_ABS_PATH',
      severity: 'error',
      message: '存在本机绝对路径或 file:// 引用，外部浏览器无法访问',
      file: fileLabel,
      line: findLineNumber(text, absMatch.index),
      evidence: absMatch[0].slice(0, 120),
      fixHint: '改为相对路径（如 ./assets/...）或将资源内联',
    });
  }

  const localhostMatch = HARDCODED_LOCALHOST_RE.exec(text);
  if (localhostMatch) {
    errors.push({
      code: 'SHARE_HTML_HARDCODED_LOCALHOST',
      severity: 'error',
      message: '存在硬编码 localhost/127.0.0.1 请求地址，同事访问时会连向其本机',
      file: fileLabel,
      line: findLineNumber(text, localhostMatch.index),
      evidence: localhostMatch[0].slice(0, 120),
      fixHint: '静态 HTML Demo 请改为本地 Mock 数据；如需真实后端请改为分享开发服务器',
    });
  }
}

export interface HtmlLintInput {
  readonly html: string;
  readonly entryFileName: string;
  readonly bundleRoot?: string;
  readonly entryDir?: string;
}

export async function lintHtmlArtifactForShare(input: HtmlLintInput): Promise<{
  readonly errors: ShareLintDiagnostic[];
  readonly warnings: ShareLintDiagnostic[];
}> {
  const errors: ShareLintDiagnostic[] = [];
  const warnings: ShareLintDiagnostic[] = [];
  const { html, entryFileName, bundleRoot, entryDir } = input;

  scanTextForForbiddenUrls(html, entryFileName, errors);

  // Uncompiled TS/JSX script entry check
  UNCOMPILED_SCRIPT_SRC_RE.lastIndex = 0;
  const tsScriptMatch = UNCOMPILED_SCRIPT_SRC_RE.exec(html);
  if (tsScriptMatch) {
    errors.push({
      code: 'SHARE_HTML_UNCOMPILED_SOURCE',
      severity: 'error',
      message: `引用了未编译源文件 ${tsScriptMatch[1]}，浏览器无法直接执行`,
      file: entryFileName,
      line: findLineNumber(html, tsScriptMatch.index),
      evidence: tsScriptMatch[0].slice(0, 160),
      fixHint: '请先执行构建输出 dist/index.html，或打包为单文件自包含 HTML',
    });
  } else if (!IMPORTMAP_RE.test(html)) {
    const scriptBodyRe = /<script[^>]*type\s*=\s*["']module["'][^>]*>([\s\S]*?)<\/script>/gi;
    let scriptMatch: RegExpExecArray | null;
    while ((scriptMatch = scriptBodyRe.exec(html)) !== null) {
      const body = scriptMatch[1] ?? '';
      BARE_ESM_IMPORT_RE.lastIndex = 0;
      const bare = BARE_ESM_IMPORT_RE.exec(body);
      if (bare) {
        errors.push({
          code: 'SHARE_HTML_UNCOMPILED_SOURCE',
          severity: 'error',
          message: `内联 module script 包含未解析裸包名导入 "${bare[1]}"`,
          file: entryFileName,
          line: findLineNumber(html, scriptMatch.index + bare.index),
          evidence: bare[0].slice(0, 140),
          fixHint: '添加 <script type="importmap"> 或打包为自包含 JS',
        });
        break;
      }
    }
  }

  // Relative asset existence check + scan referenced local CSS/JS
  const rootDir = bundleRoot ?? entryDir;
  if (rootDir) {
    let realRoot: string | null = null;
    try {
      realRoot = await fsp.realpath(rootDir);
    } catch {
      realRoot = null;
    }
    const baseDir = entryDir ?? rootDir;
    const refs = scanHtmlDependencies(html);
    const seenFiles = new Set<string>();
    const queue = refs.map((r) => ({ fromDir: baseDir, ref: r }));

    while (queue.length > 0 && seenFiles.size < 64) {
      const item = queue.shift()!;
      const target = path.resolve(item.fromDir, item.ref.normalizedRelPath);
      const targetReal = await fsp.realpath(target).catch(() => null);
      if (!targetReal || (realRoot && !isStrictlyInside(targetReal, realRoot))) {
        errors.push({
          code: 'SHARE_HTML_MISSING_ASSET',
          severity: 'error',
          message: `相对资源缺失或未包含在快照中：${item.ref.rawSpecifier}`,
          file: entryFileName,
          evidence: item.ref.rawSpecifier,
          fixHint: '确认资源位于同一项目目录内并使用正确的相对路径',
        });
        continue;
      }
      if (seenFiles.has(targetReal)) continue;
      seenFiles.add(targetReal);
      if (item.ref.kindHint === 'js' || item.ref.kindHint === 'css') {
        const subText = await fsp.readFile(targetReal, 'utf8').catch(() => '');
        if (!subText) continue;
        const relLabel = path.basename(targetReal);
        scanTextForForbiddenUrls(subText, relLabel, errors);
        const subRefs =
          item.ref.kindHint === 'css' ? scanCssDependencies(subText) : scanJsDependencies(subText);
        const subDir = path.dirname(targetReal);
        for (const subRef of subRefs) {
          queue.push({ fromDir: subDir, ref: subRef });
        }
      }
    }
  }

  // Canvas-only warning
  const hasCanvas = /<canvas\b/i.test(html);
  const semanticMatches = html.match(SEMANTIC_DOM_TAG_RE) ?? [];
  if (hasCanvas && semanticMatches.length < 3) {
    warnings.push({
      code: 'SHARE_HTML_CANVAS_ONLY',
      severity: 'warning',
      message: '页面主要为 <canvas> 绘制且语义 DOM 很少，元素级标注定位粒度会偏粗',
      file: entryFileName,
      fixHint: '如无强要求可忽略；如需精细标注，建议保留语义化外层 DOM 控件',
    });
  }

  return { errors, warnings };
}
