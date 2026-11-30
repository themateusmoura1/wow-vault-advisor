import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { parseSimcProfile } from './parser';
import type { ParsedItem, RecommendationResult, SimComparisonResult } from './types';

export interface SimcRunInput {
  simcText: string;
  iterations?: number;
  fightStyle?: string;
  desiredTargets?: number;
  maxTimeSeconds?: number;
}

export interface SimcRunResult {
  meanDps?: number;
  htmlPath?: string;
  jsonPath?: string;
  stdout: string;
  stderr: string;
  command: string[];
}

export interface SimPreset {
  key: 'st' | 'aoe5' | 'aoe10';
  label: string;
  desiredTargets: number;
  maxTimeSeconds: number;
  iterations: number;
  fightStyle: 'Patchwerk';
}

const DEFAULT_SIMC_BIN = process.env.SIMC_BIN || 'simc';

export const SIM_PRESETS: Record<SimPreset['key'], SimPreset> = {
  st: {
    key: 'st',
    label: 'Single Target',
    desiredTargets: 1,
    maxTimeSeconds: 240,
    iterations: 300,
    fightStyle: 'Patchwerk',
  },
  aoe5: {
    key: 'aoe5',
    label: 'AoE 5 Target',
    desiredTargets: 5,
    maxTimeSeconds: 60,
    iterations: 300,
    fightStyle: 'Patchwerk',
  },
  aoe10: {
    key: 'aoe10',
    label: 'AoE 10 Target',
    desiredTargets: 10,
    maxTimeSeconds: 60,
    iterations: 300,
    fightStyle: 'Patchwerk',
  },
};

function extractMeanDps(stdout: string): number | undefined {
  const patterns = [
    /Player:\s.*?DPS=([0-9]+(?:\.[0-9]+)?)/is,
    /DPS(?:=|\s+)([0-9]+(?:\.[0-9]+)?)/i,
    /mean=([0-9]+(?:\.[0-9]+)?)/i,
    /\b([0-9]+(?:\.[0-9]+)?)\s+dps\b/i,
  ];

  for (const pattern of patterns) {
    const match = stdout.match(pattern);
    if (match) return Number(match[1]);
  }

  return undefined;
}

function buildReplacementLine(slot: string, choice: ParsedItem): string {
  const parts: string[] = [''];
  if (choice.id) parts.push(`id=${choice.id}`);
  if (choice.enchantId) parts.push(`enchant_id=${choice.enchantId}`);
  if (choice.gems?.length) parts.push(`gem_id=${choice.gems.join('/')}`);
  if (choice.bonusId) parts.push(`bonus_id=${choice.bonusId}`);
  if (choice.craftedStats?.length) parts.push(`crafted_stats=${choice.craftedStats.join('/')}`);
  if (typeof choice.craftingQuality === 'number') parts.push(`crafting_quality=${choice.craftingQuality}`);
  if (choice.itemName) parts.push(`name=${choice.itemName.replace(/\s+/g, '_')}`);
  return `${slot}=${parts.join(',')}`;
}

function detectReplacementSlot(choice: ParsedItem, equipped: ParsedItem[]): string | undefined {
  const slot = choice.normalizedSlot || choice.slot;
  if (!slot || slot.startsWith('vault_choice_')) return undefined;

  if (equipped.some((item) => item.normalizedSlot === slot || item.slot === slot)) {
    return equipped.find((item) => item.normalizedSlot === slot || item.slot === slot)?.slot;
  }

  if (slot === 'finger') {
    const rings = equipped.filter((item) => ['finger1', 'finger2'].includes(item.normalizedSlot || item.slot));
    return rings.sort((a, b) => (a.itemLevel ?? 0) - (b.itemLevel ?? 0))[0]?.slot;
  }

  if (slot === 'trinket') {
    const trinkets = equipped.filter((item) => ['trinket1', 'trinket2'].includes(item.normalizedSlot || item.slot));
    return trinkets.sort((a, b) => (a.itemLevel ?? 0) - (b.itemLevel ?? 0))[0]?.slot;
  }

  return undefined;
}

function patchOriginalSimcProfile(simcText: string, choice: ParsedItem, equipped: ParsedItem[]): string | undefined {
  const replacementSlot = detectReplacementSlot(choice, equipped);
  if (!replacementSlot) return undefined;

  const lines = simcText.split(/\r?\n/);
  const replacementPattern = new RegExp(`^${replacementSlot}=`);
  const lineIndex = lines.findIndex((line) => replacementPattern.test(line.trim()));
  if (lineIndex === -1) return undefined;

  lines[lineIndex] = buildReplacementLine(replacementSlot, choice);
  return lines.join('\n');
}

export async function runLocalSimc(input: SimcRunInput): Promise<SimcRunResult> {
  const tempDir = await mkdtemp(join(tmpdir(), 'wow-vault-simc-'));
  const profilePath = join(tempDir, 'profile.simc');
  const jsonPath = join(tempDir, 'result.json');
  const htmlPath = join(tempDir, 'result.html');

  await writeFile(profilePath, input.simcText, 'utf8');

  const command = [
    DEFAULT_SIMC_BIN,
    profilePath,
    `iterations=${input.iterations ?? 300}`,
    `fight_style=${input.fightStyle ?? 'Patchwerk'}`,
    `desired_targets=${input.desiredTargets ?? 1}`,
    `max_time=${input.maxTimeSeconds ?? 240}`,
    `json2=${jsonPath}`,
    `html=${htmlPath}`,
  ];

  const result = await new Promise<SimcRunResult>((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', reject);
    child.on('close', async (code) => {
      if (code !== 0) {
        reject(new Error(`simc exited with code ${code}\n${stderr || stdout}`));
        return;
      }

      let jsonText = '';
      try {
        jsonText = await readFile(jsonPath, 'utf8');
      } catch {
        jsonText = '';
      }

      let meanDps = extractMeanDps(stdout);
      if (!meanDps && jsonText) {
        try {
          const parsed = JSON.parse(jsonText);
          meanDps = parsed?.sim?.statistics?.raid_dps?.mean
            ?? parsed?.statistics?.raid_dps?.mean
            ?? parsed?.players?.[0]?.collected_data?.dps?.mean;
        } catch {
          // ignore JSON parse issues for now
        }
      }

      resolve({
        meanDps,
        stdout,
        stderr,
        command,
        htmlPath,
        jsonPath,
      });
    });
  });

  await rm(tempDir, { recursive: true, force: true });
  return result;
}

export async function compareVaultChoicesWithSimc(
  simcText: string,
  rankedResult?: RecommendationResult,
  preset: SimPreset = SIM_PRESETS.st,
): Promise<SimComparisonResult[]> {
  const parsed = parseSimcProfile(simcText);
  if (!parsed.weeklyRewardChoices.length) return [];

  const baselineRun = await runLocalSimc({
    simcText,
    iterations: preset.iterations,
    desiredTargets: preset.desiredTargets,
    maxTimeSeconds: preset.maxTimeSeconds,
    fightStyle: preset.fightStyle,
  });
  const baselineDps = baselineRun.meanDps;
  const results: SimComparisonResult[] = [];

  const rankedChoices = rankedResult?.rankedChoices?.length
    ? rankedResult.rankedChoices.slice(0, 3).map((entry) => entry.choice)
    : parsed.weeklyRewardChoices.slice(0, 3);

  for (const choice of rankedChoices) {
    const patchedProfile = patchOriginalSimcProfile(simcText, choice.item, parsed.equipped);
    if (!patchedProfile) {
      results.push({
        baselineDps,
        choiceIndex: choice.index,
        choiceName: choice.item.itemName,
        error: 'Could not map this vault item to a specific equipped slot for local sim.',
      });
      continue;
    }

    try {
      const run = await runLocalSimc({
        simcText: patchedProfile,
        iterations: preset.iterations,
        desiredTargets: preset.desiredTargets,
        maxTimeSeconds: preset.maxTimeSeconds,
        fightStyle: preset.fightStyle,
      });
      const simmedDps = run.meanDps;
      const dpsDelta = typeof baselineDps === 'number' && typeof simmedDps === 'number' ? simmedDps - baselineDps : undefined;
      const percentDelta = typeof baselineDps === 'number' && typeof dpsDelta === 'number' && baselineDps !== 0
        ? (dpsDelta / baselineDps) * 100
        : undefined;

      results.push({
        baselineDps,
        choiceIndex: choice.index,
        choiceName: choice.item.itemName,
        simmedDps,
        dpsDelta,
        percentDelta,
      });
    } catch (error) {
      results.push({
        baselineDps,
        choiceIndex: choice.index,
        choiceName: choice.item.itemName,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}
