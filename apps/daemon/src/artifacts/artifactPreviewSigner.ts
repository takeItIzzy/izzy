import crypto from 'node:crypto';
import path from 'node:path';
import { constantTimeTokenEqual } from '../http/authMiddleware';

export interface ArtifactPreviewSigner {
  sign(artifactId: string, versionId: string): string;
  verify(token: string, artifactId: string, versionId: string): boolean;
  buildPreviewUrl(artifactId: string, versionId: string, entryRelPath: string): string;
  signLocal(grantId: string): string;
  verifyLocal(token: string, grantId: string): boolean;
  buildLocalPreviewUrl(grantId: string, entryRelPath: string): string;
}

const HTML_EXT_RE = /\.html?$/i;

export function defaultHtmlEntryName(sourcePath?: string, snapshotPath?: string): string {
  const fromSource = sourcePath ? path.posix.basename(sourcePath.replace(/\\/g, '/')) : '';
  if (fromSource && HTML_EXT_RE.test(fromSource)) {
    return fromSource;
  }
  const fromSnapshot = snapshotPath ? path.basename(snapshotPath) : '';
  if (fromSnapshot && HTML_EXT_RE.test(fromSnapshot)) {
    return fromSnapshot;
  }
  return 'index.html';
}

function encodePosixPathSegments(posixRelPath: string): string {
  return posixRelPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function createArtifactPreviewSigner(secret: string): ArtifactPreviewSigner {
  const sign = (artifactId: string, versionId: string): string =>
    crypto
      .createHmac('sha256', secret)
      .update(`izzy-artifact-preview:v1:${artifactId}:${versionId}`)
      .digest('base64url')
      .slice(0, 32);

  const signLocal = (grantId: string): string =>
    crypto
      .createHmac('sha256', secret)
      .update(`izzy-local-preview:v1:${grantId}`)
      .digest('base64url')
      .slice(0, 32);

  return {
    sign,
    verify(token: string, artifactId: string, versionId: string): boolean {
      if (!token || !artifactId || !versionId) return false;
      return constantTimeTokenEqual(sign(artifactId, versionId), token);
    },
    buildPreviewUrl(artifactId: string, versionId: string, entryRelPath: string): string {
      const token = sign(artifactId, versionId);
      const cleanEntry = entryRelPath.replace(/\\/g, '/').replace(/^\/+/, '') || 'index.html';
      return `/preview/artifacts/${token}/${encodeURIComponent(artifactId)}/${encodeURIComponent(versionId)}/${encodePosixPathSegments(cleanEntry)}`;
    },
    signLocal,
    verifyLocal(token: string, grantId: string): boolean {
      if (!token || !grantId) return false;
      return constantTimeTokenEqual(signLocal(grantId), token);
    },
    buildLocalPreviewUrl(grantId: string, entryRelPath: string): string {
      const token = signLocal(grantId);
      const cleanEntry = entryRelPath.replace(/\\/g, '/').replace(/^\/+/, '') || 'index.html';
      return `/preview/local/${token}/${encodeURIComponent(grantId)}/${encodePosixPathSegments(cleanEntry)}`;
    },
  };
}
