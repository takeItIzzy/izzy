import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ShareLintDiagnostic, SharePreflightReport, ShareTarget } from '@izzy/shared';
import type { BrowserControllerService } from '../../browser/browserControllerService';
import type { ArtifactRepo } from '../../db/repos/artifactRepo';
import type { WorkspaceRepo } from '../../db/repos/workspaceRepo';
import type { MobileSettingsStore } from '../../mobile/mobileSettingsStore';
import { lintLocalServerForShare } from './devServerLintRules';
import { lintHtmlArtifactForShare } from './htmlShareLintRules';

export interface SharePreflightLinterDeps {
  readonly workspaceRepo: WorkspaceRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly settingsStore: MobileSettingsStore;
  readonly browserController?: BrowserControllerService;
  readonly getDaemonPort?: () => number;
  readonly getMcpBridgePort?: () => number | null;
}

export function createSharePreflightLinter(deps: SharePreflightLinterDeps) {
  return async function runPreflight(
    workspaceId: string,
    target: ShareTarget,
    opts?: { readonly runRuntimeProbe?: boolean },
  ): Promise<SharePreflightReport> {
    const errors: ShareLintDiagnostic[] = [];
    const warnings: ShareLintDiagnostic[] = [];

    if (!deps.settingsStore.getShareDomainConfig()) {
      errors.push({
        code: 'SHARE_DOMAIN_UNCONFIGURED',
        severity: 'error',
        message: '尚未配置分享域名',
        fixHint: '在设置或远程连接中配置 baseDomain（如 example.com）',
      });
    }

    if (target.kind === 'artifact_html') {
      const artifact = deps.artifactRepo.findById(target.artifactId);
      if (!artifact || artifact.workspaceId !== workspaceId) {
        errors.push({
          code: 'SHARE_HTML_MISSING_ASSET',
          severity: 'error',
          message: `未找到 HTML 产物：${target.artifactId}`,
          fixHint: '请确认产物 ID 属于当前工作区',
        });
      } else {
        const versionId =
          target.versionMode === 'pinned' && target.pinnedVersionId
            ? target.pinnedVersionId
            : artifact.latestVersionId;
        const version = versionId
          ? deps.artifactRepo.findVersionById(artifact.id, versionId)
          : null;
        const filePath = version?.snapshotPath ?? artifact.snapshotPath;
        const html = await fsp.readFile(filePath, 'utf8').catch(() => '');
        const res = await lintHtmlArtifactForShare({
          html,
          entryFileName: path.basename(artifact.sourcePath ?? filePath),
          bundleRoot: version?.bundleRoot,
          entryDir: path.dirname(filePath),
        });
        errors.push(...res.errors);
        warnings.push(...res.warnings);
      }
    } else {
      const workspace = deps.workspaceRepo.findById(workspaceId);
      const workspaceRoot = workspace?.worktreePath ?? workspace?.sourcePath;
      const res = await lintLocalServerForShare({
        port: target.port,
        initialPath: target.initialPath,
        workspaceRoot,
        workspaceId,
        daemonPort: deps.getDaemonPort?.(),
        mcpPort: deps.getMcpBridgePort?.(),
        runRuntimeProbe: opts?.runRuntimeProbe,
        browserController: deps.browserController,
      });
      errors.push(...res.errors);
      warnings.push(...res.warnings);
    }

    return {
      ok: errors.length === 0,
      targetKind: target.kind,
      errors,
      warnings,
      checkedAt: Date.now(),
    };
  };
}
