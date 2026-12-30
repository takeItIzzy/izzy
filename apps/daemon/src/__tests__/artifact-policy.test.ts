import { describe, expect, it } from 'vitest';
import { isAutoArtifactCandidate } from '../artifacts/artifactPolicy';

describe('isAutoArtifactCandidate', () => {
  it('accepts HTML, image, and video deliverables outside ignored directories', () => {
    expect(isAutoArtifactCandidate('ui/checkout-card.html')).toBe(true);
    expect(isAutoArtifactCandidate('index.htm')).toBe(true);
    expect(isAutoArtifactCandidate('assets/architecture.png')).toBe(true);
    expect(isAutoArtifactCandidate('shots/preview.jpg')).toBe(true);
    expect(isAutoArtifactCandidate('diagram.svg')).toBe(true);
    expect(isAutoArtifactCandidate('hero.webp')).toBe(true);
    expect(isAutoArtifactCandidate('motion.gif')).toBe(true);
    expect(isAutoArtifactCandidate('e2e/regression.mp4')).toBe(true);
    expect(isAutoArtifactCandidate('demo.webm')).toBe(true);

    expect(isAutoArtifactCandidate('node_modules/pkg/demo.html')).toBe(false);
    expect(isAutoArtifactCandidate('dist/assets/logo.svg')).toBe(false);
    expect(isAutoArtifactCandidate('.github/preview.png')).toBe(false);
  });

  it('rejects repository meta and ordinary documentation markdown files', () => {
    expect(isAutoArtifactCandidate('README.md')).toBe(false);
    expect(isAutoArtifactCandidate('apps/web/AGENTS.md')).toBe(false);
    expect(isAutoArtifactCandidate('CLAUDE.md')).toBe(false);
    expect(isAutoArtifactCandidate('CHANGELOG.md')).toBe(false);
    expect(isAutoArtifactCandidate('.agents/skills/foo/SKILL.md')).toBe(false);
    expect(isAutoArtifactCandidate('docs/foundation.md')).toBe(false);
    expect(isAutoArtifactCandidate('docs/deployment.md')).toBe(false);
    expect(isAutoArtifactCandidate('docs/state-management.md')).toBe(false);
    expect(isAutoArtifactCandidate('src/index.ts')).toBe(false);
  });

  it('accepts standalone report and deliverable markdown files', () => {
    expect(isAutoArtifactCandidate('reports/summary.md')).toBe(true);
    expect(isAutoArtifactCandidate('artifacts/arch.md')).toBe(true);
    expect(isAutoArtifactCandidate('deliverables/overview.markdown')).toBe(true);
    expect(isAutoArtifactCandidate('docs/plan.md')).toBe(true);
    expect(isAutoArtifactCandidate('preview.md')).toBe(true);
    expect(isAutoArtifactCandidate('architecture-report.md')).toBe(true);
    expect(isAutoArtifactCandidate('checkout-idempotency-spec.md')).toBe(true);
    expect(isAutoArtifactCandidate('架构分析报告.md')).toBe(true);
  });
});
