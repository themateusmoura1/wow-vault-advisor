import type { CharacterInfo, ParsedCommentHeader, ParsedItem, ParsedSimcProfile, SavedLoadout, WeeklyRewardChoice } from './types';

const SLOT_ALIASES: Record<string, string> = {
  shoulder: 'shoulders',
  shoulders: 'shoulders',
  finger: 'finger',
  ring: 'finger',
  trinket: 'trinket',
  mainhand: 'main_hand',
  offhand: 'off_hand',
};

const EQUIPPED_SLOTS = new Set([
  'head', 'neck', 'shoulder', 'shoulders', 'back', 'chest', 'wrist', 'hands', 'waist', 'legs', 'feet',
  'finger1', 'finger2', 'trinket1', 'trinket2', 'main_hand', 'off_hand', 'shirt', 'tabard',
]);

interface PendingItemComment {
  itemName?: string;
  itemLevel?: number;
}

function toNumber(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseKeyValueLine(line: string): { key: string; value: string } | null {
  const match = line.match(/^([a-zA-Z0-9_]+)=(.*)$/);
  if (!match) return null;
  return { key: match[1].trim(), value: match[2].trim() };
}

function normalizeSlot(slot: string): string {
  const clean = slot.trim().toLowerCase();
  if (SLOT_ALIASES[clean]) return SLOT_ALIASES[clean];
  if (/^finger[12]$/.test(clean)) return clean;
  if (/^trinket[12]$/.test(clean)) return clean;
  return clean;
}

function parseProfessionMap(value: string): Record<string, number> {
  return value
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce<Record<string, number>>((acc, entry) => {
      const [name, rank] = entry.split('=');
      if (!name) return acc;
      const parsedRank = toNumber(rank?.trim());
      acc[name.trim()] = parsedRank ?? 0;
      return acc;
    }, {});
}

function parseCommentLabel(commentBody: string): PendingItemComment | null {
  const match = commentBody.match(/^(.*)\((\d+)\)$/);
  if (!match) return null;
  return {
    itemName: match[1].trim(),
    itemLevel: toNumber(match[2]),
  };
}

function parseItem(slot: string, value: string, source: ParsedItem['source'], commentLabel?: PendingItemComment): ParsedItem {
  const parts = value.split(',').map((part) => part.trim());
  const initialName = commentLabel?.itemName;
  const item: ParsedItem = {
    slot,
    normalizedSlot: normalizeSlot(slot),
    raw: value,
    source,
    itemName: initialName,
    itemLevel: commentLabel?.itemLevel,
    isTierPiece: initialName ? /abyssal immolator/i.test(initialName) : false,
    tierCategory: initialName && /abyssal immolator/i.test(initialName) ? 'Abyssal Immolator' : undefined,
  };

  const first = parts[0]?.trim();
  const pipeNameMatch = first?.match(/^(.*?)\|?Hitem/);
  if (pipeNameMatch?.[1] && !item.itemName) {
    item.itemName = pipeNameMatch[1].replace(/_/g, ' ').trim();
  }

  for (const part of parts) {
    const [rawKey, ...rest] = part.split('=');
    const key = rawKey?.trim();
    const val = rest.join('=').trim();

    if (key === undefined) continue;

    if (key === 'id') item.id = toNumber(val);
    if (key === 'ilevel') item.itemLevel = toNumber(val) ?? item.itemLevel;
    if (key === 'bonus_id') item.bonusId = val;
    if (key === 'enchant_id') item.enchantId = val;
    if (key === 'gem_id') item.gems = val.split('/').map((gem) => gem.trim()).filter(Boolean);
    if (key === 'crafted_stats') item.craftedStats = val.split('/').map((stat) => stat.trim()).filter(Boolean);
    if (key === 'crafting_quality') item.craftingQuality = toNumber(val);
    if (key === 'name' && !item.itemName) item.itemName = val.replace(/_/g, ' ');
    if (key === 'slot' && val) item.normalizedSlot = normalizeSlot(val);
  }

  if (!item.isTierPiece && item.itemName && /abyssal immolator/i.test(item.itemName)) {
    item.isTierPiece = true;
    item.tierCategory = 'Abyssal Immolator';
  }

  if (!item.itemName && item.id) item.itemName = `Item ${item.id}`;
  return item;
}

function parseHeader(lines: string[]): ParsedCommentHeader {
  const commentLines = lines
    .map((line) => line.trim())
    .filter((line) => line.startsWith('#'))
    .map((line) => line.replace(/^#\s?/, '').trim());

  const header: ParsedCommentHeader = {
    raw: commentLines.join('\n'),
  };

  if (commentLines[0]) header.title = commentLines[0];

  for (const line of commentLines) {
    if (line.startsWith('SimC Addon ')) header.simcAddonVersion = line.replace('SimC Addon ', '').trim();
    if (line.startsWith('WoW ')) header.wowVersion = line.replace(/^WoW\s+/, '').trim();
    if (line.startsWith('Requires ')) header.requirements = line;
  }

  return header;
}

function parseCharacterInfo(lines: string[]): CharacterInfo {
  const info: CharacterInfo = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const isComment = line.startsWith('#');
    const content = isComment ? line.replace(/^#\s?/, '') : line;
    const kv = parseKeyValueLine(content);
    if (!kv) continue;

    switch (kv.key) {
      case 'level':
        info.level = toNumber(kv.value);
        break;
      case 'race':
        info.race = kv.value;
        break;
      case 'region':
        info.region = kv.value;
        break;
      case 'server':
        info.server = kv.value;
        break;
      case 'role':
        info.role = kv.value;
        break;
      case 'spec':
        info.spec = kv.value;
        break;
      case 'loot_spec':
        info.lootSpec = kv.value;
        break;
      case 'professions':
        info.professions = parseProfessionMap(kv.value);
        break;
      case 'talents':
        if (!isComment) info.activeTalents = kv.value;
        break;
      case 'class':
      case 'class_name':
        info.class = kv.value;
        break;
      default:
        break;
    }
  }

  const header = lines.find((line) => /^[a-z_]+="?.*"?$/.test(line.trim()));
  if (header) {
    const [klass, ...rest] = header.split('=');
    if (!info.class) info.class = klass;
    if (!info.name) info.name = rest.join('=').replace(/^"|"$/g, '');
  }

  return info;
}

function parseSavedLoadouts(lines: string[]): SavedLoadout[] {
  const loadouts: SavedLoadout[] = [];
  let pendingName: string | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('#')) continue;

    const content = line.replace(/^#\s?/, '').trim();
    const loadoutMatch = content.match(/^Saved Loadout:\s*(.+)$/i);
    if (loadoutMatch) {
      pendingName = loadoutMatch[1].trim();
      continue;
    }

    const kv = parseKeyValueLine(content);
    if (pendingName && kv?.key === 'talents') {
      loadouts.push({ name: pendingName, talents: kv.value });
      pendingName = undefined;
    }
  }

  if (pendingName) loadouts.push({ name: pendingName });
  return loadouts;
}

function parseWeeklyRewardChoices(lines: string[]): WeeklyRewardChoice[] {
  const choices: WeeklyRewardChoice[] = [];
  let inWeeklyRewards = false;
  let pendingLabel: PendingItemComment | undefined;
  let index = 1;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (inWeeklyRewards) continue;
      continue;
    }

    if (/^#+.*End of Weekly Reward Choices/i.test(trimmed)) {
      if (inWeeklyRewards) break;
      continue;
    }

    if (/^#+.*Weekly Reward Choices/i.test(trimmed)) {
      inWeeklyRewards = true;
      pendingLabel = undefined;
      continue;
    }

    if (!inWeeklyRewards) continue;

    if (trimmed === '#' || /^#+\s*$/.test(trimmed)) continue;

    if (trimmed.startsWith('#')) {
      const content = trimmed.replace(/^#+\s?/, '').trim();
      const label = parseCommentLabel(content);
      if (label) {
        pendingLabel = label;
        continue;
      }

      const commentKv = parseKeyValueLine(content);
      if (commentKv) {
        choices.push({
          index,
          raw: content,
          item: parseItem(commentKv.key, commentKv.value, 'vault', pendingLabel),
        });
        pendingLabel = undefined;
        index += 1;
      }
      continue;
    }

    const kv = parseKeyValueLine(trimmed);
    if (!kv) continue;

    choices.push({
      index,
      raw: trimmed,
      item: parseItem(kv.key, kv.value, 'vault', pendingLabel),
    });
    pendingLabel = undefined;
    index += 1;
  }

  return choices;
}

export function parseSimcProfile(simcText: string): ParsedSimcProfile {
  const rawLines = simcText.split(/\r?\n/);
  const trimmedNonBlankLines = rawLines.map((line) => line.trim()).filter((line) => line.length > 0);

  const equipped: ParsedItem[] = [];
  const bagItems: ParsedItem[] = [];
  const warnings: string[] = [];
  let pendingItemComment: PendingItemComment | undefined;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#')) {
      const content = line.replace(/^#\s?/, '').trim();
      const itemComment = parseCommentLabel(content);
      pendingItemComment = itemComment ?? pendingItemComment;
      continue;
    }

    const kv = parseKeyValueLine(line);
    if (!kv) continue;

    const normalizedKey = normalizeSlot(kv.key);

    if (EQUIPPED_SLOTS.has(kv.key) || EQUIPPED_SLOTS.has(normalizedKey)) {
      equipped.push(parseItem(kv.key, kv.value, 'equipped', pendingItemComment));
      pendingItemComment = undefined;
      continue;
    }

    if (/^(items|bag_item|inventory_item|item|bag)\d*$/i.test(kv.key) || kv.key.startsWith('bag_')) {
      bagItems.push(parseItem(kv.key, kv.value, 'bag', pendingItemComment));
      pendingItemComment = undefined;
      continue;
    }

    pendingItemComment = undefined;
  }

  const weeklyRewardChoices = parseWeeklyRewardChoices(rawLines);
  if (!equipped.length) warnings.push('No equipped gear lines were detected.');
  if (!weeklyRewardChoices.length) {
    warnings.push('No Weekly Reward Choices block was detected. Slot-aware vault comparison is ready, but this export does not include vault options.');
  }
  if (weeklyRewardChoices.some((choice) => !choice.item.itemName || typeof choice.item.itemLevel !== 'number')) {
    warnings.push('One or more weekly reward choices were parsed with incomplete item metadata.');
  }

  const parseConfidence = !equipped.length || !weeklyRewardChoices.length
    ? 'low'
    : warnings.length
      ? 'medium'
      : 'high';

  return {
    header: parseHeader(rawLines),
    character: parseCharacterInfo(trimmedNonBlankLines),
    savedLoadouts: parseSavedLoadouts(rawLines),
    equipped,
    bagItems,
    weeklyRewardChoices,
    warnings,
    parseConfidence,
  };
}
