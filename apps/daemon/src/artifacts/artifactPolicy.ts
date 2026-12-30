import { REPO_META_MARKDOWN_RE } from './artifactSourcePolicy';

const IGNORED_ARTIFACT_DIRS_RE =
  /(?:^|\/)(?:node_modules|\.git|\.github|\.agents|\.claude|\.cursor|\.vscode|dist|build|\.next|coverage)\//i;

const DIRECT_MEDIA_OR_HTML_RE = /\.(?:html|htm|png|jpg|jpeg|webp|gif|svg|mp4|webm)$/i;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;
export const SUPPORTED_ARTIFACT_EXT_RE =
  /\.(?:md|markdown|html|htm|png|jpg|jpeg|webp|gif|svg|mp4|webm)$/i;
const DELIVERABLE_DIR_RE =
  /(?:^|\/)(?:reports?|artifacts?|deliverables?|outputs?|previews?)\//i;
const STANDALONE_REPORT_STEM_RE =
  /(?:^|[-_.])(?:report|summary|analysis|audit|review|spec|rfc|prd|plan|design|proposal|preview|walkthrough|benchmark)(?:[-_.]|$)|(?:报告|方案|总结|评审|分析)/i;

function normalizeSlashPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').trim();
}

/**
 * Determines whether a workspace file edited/created by an agent should
 * be automatically promoted to an Artifact.
 */
export function isAutoArtifactCandidate(filePath: string): boolean {
  const normalized = normalizeSlashPath(filePath);
  if (!normalized) return false;

  if (IGNORED_ARTIFACT_DIRS_RE.test(normalized)) {
    return false;
  }

  if (DIRECT_MEDIA_OR_HTML_RE.test(normalized)) {
    return true;
  }

  if (!MARKDOWN_EXT_RE.test(normalized)) {
    return false;
  }

  const slashIdx = normalized.lastIndexOf('/');
  const basename = slashIdx === -1 ? normalized : normalized.slice(slashIdx + 1);
  if (REPO_META_MARKDOWN_RE.test(basename)) {
    return false;
  }

  if (DELIVERABLE_DIR_RE.test(normalized)) {
    return true;
  }

  const stem = basename.replace(MARKDOWN_EXT_RE, '');
  return STANDALONE_REPORT_STEM_RE.test(stem);
}
