import type { ArchonItemStat, ArchonSnapshot } from './types';

const DEFAULT_SOURCE_URL = 'https://www.archon.gg/wow/builds/demonology/warlock/mythic-plus/gear-and-tier-set/10/all-dungeons/this-week';

const EMBEDDED_ARCHON_TEXT = `## Demonology Warlock Gear Tables
Main-HandMax KeyPopularity
[Aln'hara Cane](https://www.wowhead.com/item=245770)+2060.1%
[Final Grade](https://www.wowhead.com/item=193707)+185.6%
[Spire of the Furious Construct](https://www.wowhead.com/item=258047)+184.0%

Off-HandMax KeyPopularity
[Elderbloom Lantern](https://www.wowhead.com/item=249672)+172.9%
[Vexamus' Expulsion Rod](https://www.wowhead.com/item=193709)+182.4%
[BiS](https://www.wowhead.com/item=249276) Grimoire of the Eternal Light+182.2%

TrinketMax KeyPopularity
[BiS](https://www.wowhead.com/item=250144) Emberwing Feather+2056.1%
[Crucible of Erratic Energies](https://www.wowhead.com/item=264507)+1943.0%
[Heart of Wind](https://www.wowhead.com/item=250256)+2024.2%

RingsMax KeyPopularity
[BiS](https://www.wowhead.com/item=251217) Occlusion of Void+2042.9%
[Omission of Light](https://www.wowhead.com/item=251093)+2034.3%
[Purloined Wedding Ring](https://www.wowhead.com/item=49812)+2022.7%

HeadMax KeyPopularity
[BiS](https://www.wowhead.com/item=250042) Abyssal Immolator's Smoldering Flames+2062.0%
[Silvermoon Sunspire](https://www.wowhead.com/item=266429)+1713.0%
[Organized Pontificator's Mask](https://www.wowhead.com/item=193703)+188.5%

NeckMax KeyPopularity
[Amani Heartstring Pendant](https://www.wowhead.com/item=265739)+1935.1%
[Barbed Ymirheim Choker](https://www.wowhead.com/item=50228)+2023.7%
[Nocturnal Thorncharm](https://www.wowhead.com/item=249626)+188.5%

ShouldersMax KeyPopularity
[Abyssal Immolator's Fury](https://www.wowhead.com/item=250040)+2031.8%
[BiS](https://www.wowhead.com/item=251085) Mantle of Dark Devotion+2019.3%
[Nysarra's Mantle](https://www.wowhead.com/item=251213)+1913.8%

BackMax KeyPopularity
[BiS](https://www.wowhead.com/item=239656) Adherent's Silken Shroud+2019.9%
[Defiant Defender's Drape](https://www.wowhead.com/item=260312)+2017.5%
[Voidbreaker's Mantle](https://www.wowhead.com/item=257174)+1810.8%

ChestMax KeyPopularity
[BiS](https://www.wowhead.com/item=250045) Abyssal Immolator's Dreadrobe+2065.5%
[Palebone Robes](https://www.wowhead.com/item=49825)+185.8%
[Bronze Challenger's Robe](https://www.wowhead.com/item=193720)+184.5%

WristMax KeyPopularity
[BiS](https://www.wowhead.com/item=239648) Martyr's Bindings+2020.5%
[Sprawling Wristroots](https://www.wowhead.com/item=249636)+1814.3%
[Voracious Wristwraps](https://www.wowhead.com/item=249315)+2010.7%

GlovesMax KeyPopularity
[BiS](https://www.wowhead.com/item=250043) Abyssal Immolator's Grasps+2064.2%
[Sprawling Tendrils](https://www.wowhead.com/item=249631)+198.4%
[Vilehex Bonds](https://www.wowhead.com/item=251172)+175.9%

BeltMax KeyPopularity
[Hara'ti Defender's Sash](https://www.wowhead.com/item=263265)+1924.9%
[Endless March Waistwrap](https://www.wowhead.com/item=249319)+2017.3%
[Clasp of Compliance](https://www.wowhead.com/item=251102)+1910.8%

LegsMax KeyPopularity
[BiS](https://www.wowhead.com/item=250041) Abyssal Immolator's Pillars+2066.8%
[Sprawling Rootstockings](https://www.wowhead.com/item=249633)+189.1%
[Commander's Faded Breeches](https://www.wowhead.com/item=251090)+186.0%

FeetMax KeyPopularity
[Lightbinder Treads](https://www.wowhead.com/item=258584)+1919.9%
[Ice-Steeped Sandals](https://www.wowhead.com/item=49805)+1918.3%
[Sprawling Rootpads](https://www.wowhead.com/item=249630)+1913.5%

### Most Popular Demonology Warlock Tier Set Slots
[Abyssal Immolator's Pillars](https://www.wowhead.com/item=250041)66.8%
[Abyssal Immolator's Dreadrobe](https://www.wowhead.com/item=250045)65.5%
[Abyssal Immolator's Grasps](https://www.wowhead.com/item=250043)64.2%
[Abyssal Immolator's Smoldering Flames](https://www.wowhead.com/item=250042)62.0%
[Abyssal Immolator's Fury](https://www.wowhead.com/item=250040)31.8%
`;

const SLOT_NAME_MAP: Record<string, string> = {
  'Main-Hand': 'main_hand',
  'Off-Hand': 'off_hand',
  Trinket: 'trinket',
  Rings: 'finger',
  Head: 'head',
  Neck: 'neck',
  Shoulders: 'shoulders',
  Back: 'back',
  Chest: 'chest',
  Wrist: 'wrist',
  Gloves: 'hands',
  Belt: 'waist',
  Legs: 'legs',
  Feet: 'feet',
};

function titleToSlot(title: string): string | undefined {
  return SLOT_NAME_MAP[title.trim()];
}

function parseItemLine(line: string): ArchonItemStat | null {
  const itemMatch = line.match(/\[(.*?)\]\(https:\/\/www\.wowhead\.com\/item=(\d+)\)(.*)$/);
  if (!itemMatch) return null;

  const label = itemMatch[1].trim();
  const itemId = Number(itemMatch[2]);
  const tail = itemMatch[3] || '';
  const isBis = label === 'BiS';

  const nameMatch = tail.match(/\s*([^+\n]+?)(?=\+\d|\d+\.\d+%|$)/);
  const popularityMatch = tail.match(/(\d+(?:\.\d+)?)%/);
  const maxKeyMatch = tail.match(/\+(\d+)/);

  const name = isBis
    ? (nameMatch?.[1]?.trim() || `Item ${itemId}`)
    : label;

  return {
    name,
    itemId: Number.isFinite(itemId) ? itemId : undefined,
    popularity: popularityMatch ? Number(popularityMatch[1]) : undefined,
    maxKey: maxKeyMatch ? Number(maxKeyMatch[1]) : undefined,
    isBis,
  };
}

export function parseArchonSnapshot(markdown: string, sourceUrl = DEFAULT_SOURCE_URL): ArchonSnapshot {
  const lines = markdown.split(/\r?\n/);
  const topBySlot: Record<string, ArchonItemStat[]> = {};
  const tierItems: ArchonItemStat[] = [];
  const notes: string[] = [];

  let currentSlot: string | undefined;
  let inTierSection = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.includes('### Most Popular Demonology Warlock Tier Set Slots')) {
      inTierSection = true;
      currentSlot = undefined;
      continue;
    }

    const slotHeader = titleToSlot(line.replace(/Max KeyPopularity$/, '').replace(/Popularity$/, ''));
    if (slotHeader) {
      currentSlot = slotHeader;
      inTierSection = false;
      if (!topBySlot[currentSlot]) topBySlot[currentSlot] = [];
      continue;
    }

    const parsedItem = parseItemLine(line);
    if (!parsedItem) continue;

    if (inTierSection) {
      tierItems.push(parsedItem);
      continue;
    }

    if (currentSlot) {
      topBySlot[currentSlot].push(parsedItem);
    }
  }

  const preferredTierSlots = tierItems
    .slice()
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .slice(0, 4)
    .map((item) => {
      const lower = item.name.toLowerCase();
      if (lower.includes('smoldering flames')) return 'head';
      if (lower.includes('fury')) return 'shoulders';
      if (lower.includes('dreadrobe')) return 'chest';
      if (lower.includes('grasps')) return 'hands';
      if (lower.includes('pillars')) return 'legs';
      return '';
    })
    .filter(Boolean);

  notes.push('Derived from Archon Demonology Warlock Mythic+ gear and tier page.');
  notes.push('Tier slot preference is inferred from the most popular tier items on Archon.');

  return {
    sourceUrl,
    focus: 'mythic-plus',
    fetchedAt: new Date().toISOString(),
    spec: 'demonology-warlock',
    topBySlot,
    preferredTierSlots,
    tierItems,
    notes,
  };
}

export const embeddedArchonSnapshot = parseArchonSnapshot(EMBEDDED_ARCHON_TEXT);
