import { readFileSync } from 'node:fs';
import { parseSimcProfile } from '../src/parser.ts';

const simcText = readFileSync(new URL('../sims/fixtures/demonology-2026-04-08-vault-real.simc', import.meta.url), 'utf8');
const parsed = parseSimcProfile(simcText);

console.log(JSON.stringify({
  weeklyRewardCount: parsed.weeklyRewardChoices.length,
  weeklyRewards: parsed.weeklyRewardChoices.map((choice) => ({
    index: choice.index,
    slot: choice.item.slot,
    normalizedSlot: choice.item.normalizedSlot,
    itemName: choice.item.itemName,
    itemLevel: choice.item.itemLevel,
    id: choice.item.id,
  })),
  warnings: parsed.warnings,
}, null, 2));
