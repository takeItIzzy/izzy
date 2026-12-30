import type { ButlerConfirmation, ButlerMemory, ProviderId } from '@izzy/shared';
import type { ProviderProcessPool } from '../providers/processPool';
import {
  buildHandoffCapsule,
  compactRollingSummary,
  HANDOFF_RECENT_ENTRIES,
  packRecentDialogue,
  shouldRolloverSegment,
} from './butlerContextBuilder';
import type { ButlerActiveWatchSnapshot } from './butlerWatchService';
import type { ButlerConfigRepo } from './repos/butlerConfigRepo';
import type { ButlerEntryRepo } from './repos/butlerEntryRepo';
import type { ButlerSegment, ButlerSegmentRepo } from './repos/butlerSegmentRepo';

export interface PreparedButlerSegment {
  readonly segment: ButlerSegment;
  readonly resumeProviderSessionId?: string;
  readonly handoffCapsule?: string;
}

export function prepareSegmentForTurn(input: {
  readonly targetProvider: ProviderId;
  readonly configRepo: ButlerConfigRepo;
  readonly segmentRepo: ButlerSegmentRepo;
  readonly entryRepo: ButlerEntryRepo;
  readonly processPool: ProviderProcessPool;
  readonly memories: readonly ButlerMemory[];
  readonly pendingConfirmations: readonly ButlerConfirmation[];
  readonly activeWatches?: readonly ButlerActiveWatchSnapshot[];
  readonly now: number;
  readonly excludeEntryIds?: ReadonlySet<string>;
}): PreparedButlerSegment {
  const activeSeg = input.segmentRepo.findActive();
  const decision = shouldRolloverSegment(activeSeg, input.targetProvider);

  if (!decision.rollover && activeSeg) {
    return {
      segment: activeSeg,
      resumeProviderSessionId: activeSeg.providerSessionId ?? undefined,
    };
  }

  if (activeSeg) {
    input.segmentRepo.archive(activeSeg.id, input.now);
    void input.processPool.evict(`butler:${activeSeg.id}`).catch(() => {});
  }

  const latestSeq = input.entryRepo.getLatestSeq();
  const excludeIds = input.excludeEntryIds;
  const hasExclusions = Boolean(excludeIds && excludeIds.size > 0);
  const recentLimit = HANDOFF_RECENT_ENTRIES;
  const rawRecent = input.entryRepo.listRecentAssistantAndUser(
    hasExclusions ? recentLimit + excludeIds!.size : recentLimit,
  );
  const recentEntries = (
    hasExclusions ? rawRecent.filter((e) => !excludeIds!.has(e.id)) : rawRecent
  ).slice(-recentLimit);
  const packedRecent = packRecentDialogue(recentEntries);
  const storedConfig = input.configRepo.find();
  let rollingSummary = storedConfig?.rollingSummary ?? '';

  if (recentEntries.length > 0 && storedConfig) {
    const boundarySeq = packedRecent.firstIncludedSeq ?? recentEntries[0]!.seq;
    const uncompactedEnd = boundarySeq - 1;
    if (uncompactedEnd > storedConfig.summarizedThroughSeq) {
      const rawToCompact = input.entryRepo.listRange(
        storedConfig.summarizedThroughSeq,
        uncompactedEnd,
      );
      const toCompact = hasExclusions
        ? rawToCompact.filter((e) => !excludeIds!.has(e.id))
        : rawToCompact;
      if (toCompact.length > 0) {
        rollingSummary = compactRollingSummary(rollingSummary, toCompact);
        const compactedThroughSeq = hasExclusions
          ? toCompact[toCompact.length - 1]!.seq
          : uncompactedEnd;
        input.configRepo.updateRollingSummary(rollingSummary, compactedThroughSeq, input.now);
      }
    }
  }

  const nextSegment = input.segmentRepo.create(
    { provider: input.targetProvider, handoffFromSeq: latestSeq },
    input.now,
  );

  const hasActiveWatches = Boolean(input.activeWatches && input.activeWatches.length > 0);
  const hasPriorContext =
    decision.reason !== 'initial' &&
    (recentEntries.length > 0 ||
      rollingSummary.length > 0 ||
      input.pendingConfirmations.length > 0 ||
      hasActiveWatches);
  const handoffCapsule = hasPriorContext
    ? buildHandoffCapsule({
        memories: input.memories,
        rollingSummary,
        recentEntries,
        packedRecent,
        pendingConfirmations: input.pendingConfirmations,
        activeWatches: input.activeWatches,
      })
    : undefined;

  return {
    segment: nextSegment,
    ...(handoffCapsule ? { handoffCapsule } : {}),
  };
}
