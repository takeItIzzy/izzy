import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDefaultArtifactRoots,
  inspectAllowedArtifactSource,
  resolveAllowedArtifactSource,
} from '../artifacts/artifactSourcePolicy';

describe('artifactSourcePolicy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('enforces tier containment, rejects symlink/traversal escapes and izzyHome internals, and deduplicates temp aliases', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-src-policy-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const fakeHome = path.join(tmp, 'home');
    const workspaceDir = path.join(tmp, 'ws-repo');
    const izzyHome = path.join(tmp, 'izzy-home');
    const artifactsDir = path.join(izzyHome, 'artifacts');
    const providerDir = path.join(tmp, 'provider-brain');
    const externalTempDir = path.join(tmp, 'shared-shots');
    const userProjectDir = path.join(fakeHome, 'Projects', 'studio');

    await Promise.all([
      fs.mkdir(workspaceDir, { recursive: true }),
      fs.mkdir(path.join(izzyHome, 'worktrees', 'ws_other'), { recursive: true }),
      fs.mkdir(path.join(izzyHome, 'attachments'), { recursive: true }),
      fs.mkdir(providerDir, { recursive: true }),
      fs.mkdir(externalTempDir, { recursive: true }),
      fs.mkdir(userProjectDir, { recursive: true }),
    ]);

    const rootsBefore = await buildDefaultArtifactRoots({
      workspaceRoot: workspaceDir,
      izzyHome,
      artifactsDir,
      workspaceId: 'ws_1',
      homeDir: fakeHome,
      tempRoots: [externalTempDir],
      providerDataRoots: [providerDir],
      knownProjectRoots: [userProjectDir],
    });
    expect(rootsBefore.legacyArtifactFilesDir).toBeUndefined();
    await expect(fs.stat(path.join(artifactsDir, 'ws_1'))).rejects.toThrow();

    // Workspace relative & absolute
    const wsPng = path.join(workspaceDir, 'shots', 'home.png');
    await fs.mkdir(path.dirname(wsPng), { recursive: true });
    await fs.writeFile(wsPng, 'pngbytes');
    const resWsRel = await resolveAllowedArtifactSource('shots/home.png', rootsBefore);
    const resWsAbs = await resolveAllowedArtifactSource(`file://${wsPng}`, rootsBefore);
    expect(resWsRel?.tier).toBe('workspace');
    expect(resWsRel?.canonicalSourcePath).toBe('shots/home.png');
    expect(resWsAbs?.canonicalSourcePath).toBe('shots/home.png');

    // Relative path traversal outside workspace is rejected
    const outsideHtml = path.join(externalTempDir, 'outside.html');
    await fs.writeFile(outsideHtml, '<h1>temp</h1>');
    const relEscape = path.relative(workspaceDir, outsideHtml);
    expect(await resolveAllowedArtifactSource(relEscape, rootsBefore)).toBeNull();

    // Symlink inside workspace pointing outside workspace is rejected
    const outsideSecretMd = path.join(userProjectDir, 'secret.md');
    await fs.writeFile(outsideSecretMd, '# Secret');
    const symlinkInWs = path.join(workspaceDir, 'linked.md');
    await fs.symlink(outsideSecretMd, symlinkInWs);
    expect(await resolveAllowedArtifactSource('linked.md', rootsBefore)).toBeNull();

    // Temp tier allows image (including gif), video, html, markdown; rejects arbitrary files
    const tempGif = path.join(externalTempDir, 'demo.gif');
    const tempTxt = path.join(externalTempDir, 'notes.txt');
    const tempDotEnv = path.join(externalTempDir, '.env');
    await Promise.all([
      fs.writeFile(tempGif, 'gifbytes'),
      fs.writeFile(tempTxt, 'hello'),
      fs.writeFile(tempDotEnv, 'SECRET=1'),
    ]);
    const resTempGif = await resolveAllowedArtifactSource(tempGif, rootsBefore);
    expect(resTempGif?.tier).toBe('temp');
    expect(resTempGif?.kind).toBe('image');
    expect(resTempGif?.mimeType).toBe('image/gif');
    expect((await resolveAllowedArtifactSource(outsideHtml, rootsBefore))?.tier).toBe('temp');
    expect(await resolveAllowedArtifactSource(tempTxt, rootsBefore)).toBeNull();
    expect(await resolveAllowedArtifactSource(tempDotEnv, rootsBefore)).toBeNull();

    // user_space allows explicit project deliverables unless allowUserSpace=false
    const resUserMd = await resolveAllowedArtifactSource(outsideSecretMd, rootsBefore);
    expect(resUserMd?.tier).toBe('user_space');
    expect(
      await resolveAllowedArtifactSource(outsideSecretMd, rootsBefore, { allowUserSpace: false }),
    ).toBeNull();

    // izzyHome internals strictly blocked
    const otherWsShot = path.join(izzyHome, 'worktrees', 'ws_other', 'shot.png');
    const otherAttShot = path.join(izzyHome, 'attachments', 'att.png');
    await Promise.all([fs.writeFile(otherWsShot, 'png'), fs.writeFile(otherAttShot, 'png')]);
    expect(await resolveAllowedArtifactSource(otherWsShot, rootsBefore)).toBeNull();
    expect(await resolveAllowedArtifactSource(otherAttShot, rootsBefore)).toBeNull();

    // Provider tier allows markdown, html, image, video
    const provMd = path.join(providerDir, 'walkthrough.md');
    const provPng = path.join(providerDir, 'screen.png');
    await Promise.all([fs.writeFile(provMd, '# Walk'), fs.writeFile(provPng, 'png')]);
    expect((await resolveAllowedArtifactSource(provMd, rootsBefore))?.tier).toBe('provider');
    expect((await resolveAllowedArtifactSource(provPng, rootsBefore))?.tier).toBe('provider');

    // Symlink alias resolves to identical canonicalSourcePath
    const tmpLink = path.join(tmp, 'alias-dir');
    await fs.symlink(externalTempDir, tmpLink);
    const viaReal = await resolveAllowedArtifactSource(tempGif, rootsBefore);
    const viaAlias = await resolveAllowedArtifactSource(path.join(tmpLink, 'demo.gif'), rootsBefore);
    expect(viaReal?.canonicalSourcePath).toBe(viaAlias?.canonicalSourcePath);

    // Repo meta markdown skipped only when skipRepoMetaMarkdown=true
    const readme = path.join(workspaceDir, 'README.md');
    await fs.writeFile(readme, '# Readme');
    expect(await resolveAllowedArtifactSource(readme, rootsBefore, { skipRepoMetaMarkdown: true })).toBeNull();
    expect(await resolveAllowedArtifactSource(readme, rootsBefore, { skipRepoMetaMarkdown: false })).not.toBeNull();

    // Existing legacy files/ dir works read-only
    const legacyDir = path.join(artifactsDir, 'ws_1', 'files');
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.writeFile(path.join(legacyDir, 'old.png'), 'png');
    const rootsWithLegacy = await buildDefaultArtifactRoots({
      workspaceRoot: workspaceDir,
      izzyHome,
      artifactsDir,
      workspaceId: 'ws_1',
      homeDir: fakeHome,
      tempRoots: [externalTempDir],
      providerDataRoots: [providerDir],
    });
    const legacyRes = await resolveAllowedArtifactSource(path.join(legacyDir, 'old.png'), rootsWithLegacy);
    expect(legacyRes?.tier).toBe('legacy_artifact_files');
    expect(legacyRes?.canonicalSourcePath).toBe('.izzy-artifacts/old.png');
  });

  it('uses max(mtimeMs, ctimeMs) freshness for workspace docs and user_space passive ingestion', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-doc-freshness-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const fakeHome = path.join(tmp, 'home');
    const workspaceDir = path.join(tmp, 'ws-repo');
    const izzyHome = path.join(tmp, 'izzy-home');
    const artifactsDir = path.join(izzyHome, 'artifacts');
    const providerDir = path.join(tmp, 'provider-brain');
    const tempDir = path.join(tmp, 'tmp-out');
    const userDir = path.join(fakeHome, 'deliveries');
    await Promise.all([
      fs.mkdir(workspaceDir, { recursive: true }),
      fs.mkdir(izzyHome, { recursive: true }),
      fs.mkdir(providerDir, { recursive: true }),
      fs.mkdir(tempDir, { recursive: true }),
      fs.mkdir(userDir, { recursive: true }),
    ]);

    const roots = await buildDefaultArtifactRoots({
      workspaceRoot: workspaceDir,
      izzyHome,
      artifactsDir,
      workspaceId: 'ws_fresh',
      homeDir: fakeHome,
      tempRoots: [tempDir],
      providerDataRoots: [providerDir],
    });

    const oldDesignDoc = path.join(workspaceDir, 'design-system.md');
    const oldWsHtml = path.join(workspaceDir, 'existing.html');
    const oldWsPng = path.join(workspaceDir, 'existing.png');
    const oldUserVideo = path.join(userDir, 'old-video.mp4');
    const oldUserHtml = path.join(userDir, 'old-page.html');
    const copiedWithOldMtime = path.join(userDir, 'copied-final.html');
    const oldTempHtml = path.join(tempDir, 'temp-report.html');
    const oldProviderMd = path.join(providerDir, 'plan.md');
    await Promise.all([
      fs.writeFile(oldDesignDoc, '# Design System'),
      fs.writeFile(oldWsHtml, '<h1>Existing</h1>'),
      fs.writeFile(oldWsPng, 'png'),
      fs.writeFile(oldUserVideo, 'mp4'),
      fs.writeFile(oldUserHtml, '<h1>Old</h1>'),
      fs.writeFile(copiedWithOldMtime, '<h1>Copied</h1>'),
      fs.writeFile(oldTempHtml, '<h1>Temp</h1>'),
      fs.writeFile(oldProviderMd, '# Plan'),
    ]);

    // Wait briefly so cutoff is strictly newer than both mtime and ctime of old files
    await new Promise((r) => setTimeout(r, 40));
    const cutoffMs = Date.now();
    await new Promise((r) => setTimeout(r, 40));

    // Simulate `cp -p` preserving an ancient mtime while kernel bumps ctime past cutoffMs
    const past = new Date(Date.now() - 3_600_000);
    await fs.utimes(copiedWithOldMtime, past, past);

    const freshWsMd = path.join(workspaceDir, 'migration-guide.md');
    const freshWsHtml = path.join(workspaceDir, 'generated.html');
    await Promise.all([
      fs.writeFile(freshWsMd, '# Guide'),
      fs.writeFile(freshWsHtml, '<h1>New</h1>'),
    ]);

    expect(
      await inspectAllowedArtifactSource('design-system.md', roots, { minFreshnessMs: cutoffMs }),
    ).toEqual({ ok: false, reason: 'stale_workspace_doc' });
    expect(
      await inspectAllowedArtifactSource('existing.html', roots, { minFreshnessMs: cutoffMs }),
    ).toEqual({ ok: false, reason: 'stale_workspace_doc' });
    expect(
      await inspectAllowedArtifactSource(oldUserVideo, roots, { minFreshnessMs: cutoffMs }),
    ).toEqual({ ok: false, reason: 'stale_workspace_doc' });
    expect(
      await inspectAllowedArtifactSource(oldUserHtml, roots, { minFreshnessMs: cutoffMs }),
    ).toEqual({ ok: false, reason: 'stale_workspace_doc' });

    // cp -p preserved mtime must still pass via fresh ctime
    expect(
      (await inspectAllowedArtifactSource(copiedWithOldMtime, roots, { minFreshnessMs: cutoffMs }))
        .ok,
    ).toBe(true);
    expect(
      (await inspectAllowedArtifactSource('migration-guide.md', roots, { minFreshnessMs: cutoffMs }))
        .ok,
    ).toBe(true);
    expect(
      (await inspectAllowedArtifactSource('generated.html', roots, { minFreshnessMs: cutoffMs }))
        .ok,
    ).toBe(true);
    expect(
      (await inspectAllowedArtifactSource('existing.png', roots, { minFreshnessMs: cutoffMs })).ok,
    ).toBe(true);
    expect(
      (await inspectAllowedArtifactSource(oldTempHtml, roots, { minFreshnessMs: cutoffMs })).ok,
    ).toBe(true);
    expect(
      (await inspectAllowedArtifactSource(oldProviderMd, roots, { minFreshnessMs: cutoffMs })).ok,
    ).toBe(true);
  });
});
