import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSimcProfile } from '../src/parser';

interface CaseResult {
  file: string;
  parseConfidence: string;
  weeklyChoiceCount: number;
  equippedCount: number;
  warnings: string[];
  choices: Array<{ index: number; itemName?: string; itemLevel?: number; slot: string }>;
}

function collectSimcFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSimcFiles(full));
      continue;
    }
    if (entry.name.endsWith('.simc') || entry.name.endsWith('.txt')) {
      files.push(full);
    }
  }
  return files.sort();
}

const roots = [
  join(process.cwd(), 'examples'),
  join(process.cwd(), 'sims'),
];

const seen = new Set<string>();
const files = roots.flatMap((root) => collectSimcFiles(root)).filter((file) => {
  if (seen.has(file)) return false;
  seen.add(file);
  return true;
});

const results: CaseResult[] = files.map((file) => {
  const raw = readFileSync(file, 'utf8');
  const parsed = parseSimcProfile(raw);
  return {
    file: file.replace(`${process.cwd()}/`, ''),
    parseConfidence: parsed.parseConfidence,
    weeklyChoiceCount: parsed.weeklyRewardChoices.length,
    equippedCount: parsed.equipped.length,
    warnings: parsed.warnings,
    choices: parsed.weeklyRewardChoices.map((choice) => ({
      index: choice.index,
      itemName: choice.item.itemName,
      itemLevel: choice.item.itemLevel,
      slot: choice.item.normalizedSlot || choice.item.slot,
    })),
  };
});

console.log(JSON.stringify({
  totalFiles: results.length,
  results,
}, null, 2));
