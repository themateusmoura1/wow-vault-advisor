import { embeddedArchonSnapshot } from './archon';
import { parseSimcProfile } from './parser';
import type {
  ArchonItemStat,
  ArchonSnapshot,
  ChoiceRecommendation,
  ParsedItem,
  PlanSignals,
  RecommendationInput,
  RecommendationResult,
  SlotComparison,
  StructuredReasons,
} from './types';

const NON_POWER_SLOTS = new Set(['shirt', 'tabard']);

function averageItemLevel(levels: number[]): number {
  if (!levels.length) return 0;
  return levels.reduce((sum, level) => sum + level, 0) / levels.length;
}

function extractPlanSignals(plan?: string): PlanSignals {
  const raw = (plan || '').toLowerCase().split(/[^a-z0-9+]+/).filter(Boolean);
  const has = (...tokens: string[]) => tokens.some((token) => raw.includes(token));

  return {
    raw,
    raid: has('raid', 'progression', 'prog'),
    mythicPlus: raw.includes('m+') || has('mythic+', 'mythic', 'keys', 'keystone'),
    dungeon: has('dungeon', 'dungeons', 'delve', 'delves'),
    catalyst: has('catalyst', 'convert', 'conversion', 'catalysing', 'catalyzing'),
    tier: has('tier', 'set', 'setbonus', '2pc', '4pc', '4set', '2set'),
    avoidCatalystSpend: has('dont', 'avoid', 'save', 'saving', 'hold') && has('catalyst', 'charge', 'charges'),
  };
}

function getSlotFamily(slot?: string): string | undefined {
  if (!slot) return undefined;
  if (/^finger[12]$/.test(slot)) return 'finger';
  if (/^trinket[12]$/.test(slot)) return 'trinket';
  return slot;
}

function countEquippedTierPieces(equipped: ParsedItem[]): number {
  return equipped.filter((item) => item.isTierPiece).length;
}

function isTierEligibleSlot(slot?: string): boolean {
  return ['head', 'shoulders', 'chest', 'hands', 'legs'].includes(slot || '');
}

function matchesArchonItem(item: ParsedItem, archonItem: ArchonItemStat): boolean {
  if (item.id && archonItem.itemId && item.id === archonItem.itemId) return true;
  const itemName = (item.itemName || '').toLowerCase();
  const archonName = archonItem.name.toLowerCase();
  return Boolean(itemName && archonName && itemName === archonName);
}

function findArchonMatches(choice: ParsedItem, archonData: ArchonSnapshot): ArchonItemStat[] {
  const slotFamily = getSlotFamily(choice.normalizedSlot || choice.slot);
  if (!slotFamily) return [];
  return (archonData.topBySlot[slotFamily] || []).filter((archonItem) => matchesArchonItem(choice, archonItem));
}

function equippedHasArchonBest(slot: string | undefined, equipped: ParsedItem[], archonData: ArchonSnapshot): boolean {
  const slotFamily = getSlotFamily(slot);
  if (!slotFamily) return false;
  const archonItems = archonData.topBySlot[slotFamily] || [];
  return equipped.some((item) => getSlotFamily(item.normalizedSlot || item.slot) === slotFamily
    && archonItems.some((archonItem) => matchesArchonItem(item, archonItem)));
}

function findReplacementItem(choice: ParsedItem, equipped: ParsedItem[]): SlotComparison {
  const candidateSlot = choice.normalizedSlot || choice.slot;
  if (!candidateSlot || candidateSlot.startsWith('vault_choice_')) {
    return { comparedSlot: candidateSlot, confidence: 'unknown-slot' };
  }

  const directMatch = equipped.find((item) => item.normalizedSlot === candidateSlot);
  if (directMatch) {
    const delta = typeof choice.itemLevel === 'number' && typeof directMatch.itemLevel === 'number'
      ? choice.itemLevel - directMatch.itemLevel
      : undefined;

    return {
      comparedSlot: candidateSlot,
      candidateItemLevel: choice.itemLevel,
      equippedItemLevel: directMatch.itemLevel,
      delta,
      replacedItem: directMatch,
      confidence: 'direct-slot',
    };
  }

  const candidateFamily = getSlotFamily(candidateSlot);
  const familyMatches = equipped.filter((item) => getSlotFamily(item.normalizedSlot) === candidateFamily);
  if (familyMatches.length) {
    const replacedItem = familyMatches.reduce((lowest, item) => {
      const lowestLevel = lowest.itemLevel ?? Number.POSITIVE_INFINITY;
      const itemLevel = item.itemLevel ?? Number.POSITIVE_INFINITY;
      return itemLevel < lowestLevel ? item : lowest;
    }, familyMatches[0]);

    const delta = typeof choice.itemLevel === 'number' && typeof replacedItem.itemLevel === 'number'
      ? choice.itemLevel - replacedItem.itemLevel
      : undefined;

    return {
      comparedSlot: candidateFamily,
      candidateItemLevel: choice.itemLevel,
      equippedItemLevel: replacedItem.itemLevel,
      delta,
      replacedItem,
      confidence: 'family-slot',
    };
  }

  return {
    comparedSlot: candidateSlot,
    candidateItemLevel: choice.itemLevel,
    confidence: 'unknown-slot',
  };
}

function buildStructuredReasons(
  choice: ParsedItem,
  comparison: SlotComparison,
  equipped: ParsedItem[],
  equippedAverage: number,
  planSignals: PlanSignals,
  equippedTierCount: number,
  archonData: ArchonSnapshot,
): { reasons: StructuredReasons; score: number } {
  const reasons: StructuredReasons = {
    immediateUpgrade: [],
    planAware: [],
    futureValue: [],
    caveats: [],
  };

  const itemLevel = choice.itemLevel ?? 0;
  let score = itemLevel - equippedAverage;

  if (comparison.replacedItem) {
    const replacedName = comparison.replacedItem.itemName || comparison.replacedItem.slot;
    const slotLabel = comparison.comparedSlot || comparison.replacedItem.slot;
    reasons.immediateUpgrade.push(`Compares against your equipped ${slotLabel}: ${replacedName}${comparison.equippedItemLevel ? ` (${comparison.equippedItemLevel})` : ''}.`);

    if (typeof comparison.delta === 'number') {
      if (comparison.delta > 0) {
        reasons.immediateUpgrade.push(`Immediate upgrade: +${comparison.delta} item levels in that slot.`);
        score += comparison.delta * 2;
      } else if (comparison.delta === 0) {
        reasons.immediateUpgrade.push('Sidegrade on raw item level for the slot it would replace.');
      } else {
        reasons.immediateUpgrade.push(`Immediate downgrade: ${comparison.delta} item levels versus the equipped replacement slot.`);
        score += comparison.delta * 2;
      }
    } else {
      reasons.caveats.push('The replacement slot is known, but one side is missing explicit item level data.');
      score -= 2;
    }

    if (comparison.confidence === 'family-slot') {
      reasons.caveats.push('Used the lowest equipped item in that slot family (for example ring/trinket) because the vault choice did not specify finger1 vs finger2.');
    }
  } else {
    reasons.immediateUpgrade.push(`Fallback view: item level ${itemLevel || 'unknown'} versus equipped average ${equippedAverage.toFixed(1)}.`);
    reasons.caveats.push('Could not map this vault item to a specific equipped slot, so the score falls back to overall average item level.');
    if (itemLevel === 0) score -= 5;
  }

  const slotFamily = getSlotFamily(choice.normalizedSlot || choice.slot) || '';
  const name = (choice.itemName || '').toLowerCase();
  const tierCandidate = Boolean(choice.isTierPiece) || isTierEligibleSlot(slotFamily);
  const archonMatches = findArchonMatches(choice, archonData);

  if (archonMatches.length) {
    const topMatch = archonMatches[0];
    score += topMatch.isBis ? 8 : 5;
    reasons.planAware.push(`Matches an Archon ${archonData.focus} priority item${topMatch.isBis ? ' marked BiS' : ''}: ${topMatch.name}.`);
    if (typeof topMatch.popularity === 'number') {
      score += Math.min(4, topMatch.popularity / 20);
      reasons.futureValue.push(`Archon popularity signal: ${topMatch.popularity.toFixed(1)}% usage for this slot.`);
    }
  } else if (slotFamily && equippedHasArchonBest(slotFamily, equipped, archonData)) {
    score -= 4;
    reasons.caveats.push(`You already have an Archon-listed strong option in this slot family, so replacement value is lower unless the upgrade is substantial.`);
  }

  if (tierCandidate) {
    const preferredTier = archonData.preferredTierSlots.includes(slotFamily);
    if (equippedTierCount < 4) {
      const nextCount = Math.min(4, equippedTierCount + 1);
      score += preferredTier ? 8 : 4;
      reasons.futureValue.push(`Tier-eligible slot. You currently have ${equippedTierCount} equipped tier piece(s), so this could help move you toward ${nextCount}-piece value${preferredTier ? ' on an Archon-preferred tier slot' : ''}.`);
    } else {
      score += preferredTier ? 2 : 1;
      reasons.futureValue.push(`Tier-eligible slot, but your current equipped set already appears to be at 4-piece coverage${preferredTier ? ' and this is still one of Archon\'s preferred tier slots' : ''}.`);
    }

    if (planSignals.catalyst || planSignals.avoidCatalystSpend) {
      score += 3;
      reasons.planAware.push('Plan mentions catalyst pressure, so a natural tier-path item gets extra value if it saves a conversion charge.');
    }
  }

  if (planSignals.mythicPlus || planSignals.dungeon) {
    if (slotFamily === 'finger' || name.includes('signet') || name.includes('band')) {
      score += 2;
      reasons.planAware.push('Plan mentions Mythic+/dungeons, so flexible ring-style upgrades get a small bump.');
    }
    if (slotFamily === 'trinket') {
      score += 2;
      reasons.planAware.push('Mythic+ plan gives trinkets a stronger bump because effect items often change key performance meaningfully.');
    }
  }

  if (planSignals.raid) {
    if (slotFamily === 'trinket') {
      score += 3;
      reasons.planAware.push('Plan mentions raid/progression, so trinkets are weighted slightly higher.');
    }
    if (tierCandidate) {
      score += 2;
      reasons.planAware.push('Raid progression plan slightly favours tier-path pieces because set bonuses often matter more than raw sidegrade value.');
    }
  }

  if (planSignals.tier && tierCandidate) {
    score += 2;
    reasons.planAware.push('Your plan explicitly mentions tier/set value, so this tier-eligible piece gets an additional bump.');
  }

  if (!reasons.planAware.length) {
    reasons.planAware.push('No strong plan-specific adjustment applied to this choice.');
  }

  if (!reasons.futureValue.length) {
    reasons.futureValue.push('No meaningful future-value modifier applied beyond the immediate slot comparison.');
  }

  if (itemLevel === 0) {
    score -= 5;
    reasons.caveats.push('Missing item level reduces confidence heavily.');
  }

  return { reasons, score };
}

function buildChoiceRecommendation(
  choice: RecommendationResult['parsed']['weeklyRewardChoices'][number],
  equipped: ParsedItem[],
  equippedAverage: number,
  planSignals: PlanSignals,
  equippedTierCount: number,
  archonData: ArchonSnapshot,
): ChoiceRecommendation {
  const comparison = findReplacementItem(choice.item, equipped);
  const { reasons, score } = buildStructuredReasons(choice.item, comparison, equipped, equippedAverage, planSignals, equippedTierCount, archonData);
  return { choice, score, comparison, reasons };
}

function buildSummary(bestChoice: ChoiceRecommendation | undefined, equippedTierCount: number, archonData: ArchonSnapshot): string {
  if (!bestChoice) {
    return 'No Weekly Reward Choices found, so no recommendation could be made yet.';
  }

  const name = bestChoice.choice.item.itemName ? ` (${bestChoice.choice.item.itemName})` : '';
  const comparisonLine = bestChoice.comparison.replacedItem
    ? `${bestChoice.comparison.comparedSlot} vs ${bestChoice.comparison.replacedItem.itemName || bestChoice.comparison.replacedItem.slot}`
    : 'slot unclear';

  const immediate = bestChoice.reasons.immediateUpgrade[1] || bestChoice.reasons.immediateUpgrade[0] || 'Immediate upgrade context unavailable.';
  const planAware = bestChoice.reasons.planAware[0] || 'No plan-aware adjustment applied.';
  const futureValue = bestChoice.reasons.futureValue[0] || 'No future-value note.';

  return `Recommended pick: choice ${bestChoice.choice.index}${name}. ${comparisonLine}. ${immediate} Plan-aware note: ${planAware} Future-value note: ${futureValue} Current equipped tier count: ${equippedTierCount}. Archon source: ${archonData.focus}.`;
}

export function evaluateRecommendation(input: RecommendationInput): RecommendationResult {
  const parsed = parseSimcProfile(input.simcText);
  const equippedAverageItemLevel = averageItemLevel(
    parsed.equipped
      .filter((item) => !NON_POWER_SLOTS.has(item.normalizedSlot || item.slot))
      .map((item) => item.itemLevel)
      .filter((value): value is number => typeof value === 'number'),
  );
  const planSignals = extractPlanSignals(input.playerPlan);
  const equippedTierCount = countEquippedTierPieces(parsed.equipped);
  const archonData = input.archonData || embeddedArchonSnapshot;

  const rankedChoices = parsed.weeklyRewardChoices
    .map((choice) => buildChoiceRecommendation(choice, parsed.equipped, equippedAverageItemLevel, planSignals, equippedTierCount, archonData))
    .sort((a, b) => b.score - a.score);

  const bestChoice = rankedChoices[0];
  const summary = buildSummary(bestChoice, equippedTierCount, archonData);

  return {
    parsed,
    equippedAverageItemLevel,
    equippedTierCount,
    archonDataUsed: archonData,
    bestChoice,
    rankedChoices,
    summary,
  };
}
