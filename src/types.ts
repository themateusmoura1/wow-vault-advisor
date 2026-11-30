export type ItemLocation = 'equipped' | 'bag' | 'vault';

export interface CharacterInfo {
  name?: string;
  class?: string;
  spec?: string;
  lootSpec?: string;
  level?: number;
  race?: string;
  region?: string;
  server?: string;
  role?: string;
  professions?: Record<string, number>;
  activeTalents?: string;
}

export interface ParsedCommentHeader {
  raw: string;
  title?: string;
  simcAddonVersion?: string;
  wowVersion?: string;
  requirements?: string;
}

export interface SavedLoadout {
  name: string;
  talents?: string;
}

export interface ParsedItem {
  id?: number;
  slot: string;
  normalizedSlot?: string;
  itemName?: string;
  itemLevel?: number;
  bonusId?: string;
  enchantId?: string;
  gems?: string[];
  craftedStats?: string[];
  craftingQuality?: number;
  isTierPiece?: boolean;
  tierCategory?: string;
  raw: string;
  source: ItemLocation;
}

export interface WeeklyRewardChoice {
  index: number;
  item: ParsedItem;
  raw?: string;
}

export interface ParsedSimcProfile {
  header: ParsedCommentHeader;
  character: CharacterInfo;
  savedLoadouts: SavedLoadout[];
  equipped: ParsedItem[];
  bagItems: ParsedItem[];
  weeklyRewardChoices: WeeklyRewardChoice[];
  warnings: string[];
  parseConfidence: 'high' | 'medium' | 'low';
}

export interface RecommendationInput {
  simcText: string;
  playerPlan?: string;
  archonData?: ArchonSnapshot;
}

export interface ArchonItemStat {
  name: string;
  itemId?: number;
  popularity?: number;
  maxKey?: number;
  isBis?: boolean;
}

export interface ArchonSlotData {
  slot: string;
  items: ArchonItemStat[];
}

export interface ArchonSnapshot {
  sourceUrl: string;
  focus: 'raid' | 'mythic-plus';
  fetchedAt?: string;
  spec: string;
  topBySlot: Record<string, ArchonItemStat[]>;
  preferredTierSlots: string[];
  tierItems: ArchonItemStat[];
  notes: string[];
}

export interface PlanSignals {
  raw: string[];
  raid: boolean;
  mythicPlus: boolean;
  dungeon: boolean;
  catalyst: boolean;
  tier: boolean;
  avoidCatalystSpend: boolean;
}

export interface SlotComparison {
  comparedSlot?: string;
  candidateItemLevel?: number;
  equippedItemLevel?: number;
  delta?: number;
  replacedItem?: ParsedItem;
  confidence: 'direct-slot' | 'family-slot' | 'unknown-slot';
}

export interface StructuredReasons {
  immediateUpgrade: string[];
  planAware: string[];
  futureValue: string[];
  caveats: string[];
}

export interface ChoiceRecommendation {
  choice: WeeklyRewardChoice;
  score: number;
  comparison: SlotComparison;
  reasons: StructuredReasons;
}

export interface SimComparisonResult {
  baselineDps?: number;
  choiceIndex: number;
  choiceName?: string;
  simmedDps?: number;
  dpsDelta?: number;
  percentDelta?: number;
  error?: string;
}

export interface RecommendationResult {
  parsed: ParsedSimcProfile;
  equippedAverageItemLevel: number;
  equippedTierCount: number;
  archonDataUsed?: ArchonSnapshot;
  bestChoice?: ChoiceRecommendation;
  rankedChoices: ChoiceRecommendation[];
  simComparisons?: SimComparisonResult[];
  summary: string;
}
