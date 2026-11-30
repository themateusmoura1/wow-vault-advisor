import { readFileSync } from 'node:fs';
import { parseSimcProfile } from '../src/parser';

const file = process.argv[2];
if (!file) {
  console.error('Usage: tsx scripts/debug-parse.ts <simc-file>');
  process.exit(1);
}

const simc = readFileSync(file, 'utf8');
const parsed = parseSimcProfile(simc);

console.log(JSON.stringify({
  sourceFile: file,
  title: parsed.header.title,
  character: parsed.character,
  parseConfidence: parsed.parseConfidence,
  warnings: parsed.warnings,
  equippedCount: parsed.equipped.length,
  equipped: parsed.equipped.map((item) => ({
    slot: item.slot,
    normalizedSlot: item.normalizedSlot,
    itemName: item.itemName,
    itemLevel: item.itemLevel,
  })),
  weeklyRewardChoices: parsed.weeklyRewardChoices.map((choice) => ({
    index: choice.index,
    slot: choice.item.slot,
    normalizedSlot: choice.item.normalizedSlot,
    itemName: choice.item.itemName,
    itemLevel: choice.item.itemLevel,
    raw: choice.raw,
  })),
}, null, 2));
