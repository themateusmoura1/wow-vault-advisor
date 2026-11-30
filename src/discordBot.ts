import { AttachmentBuilder, ChannelType, Client, Events, GatewayIntentBits, Partials, ThreadAutoArchiveDuration, type Attachment, type Message, type TextChannel } from 'discord.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { embeddedArchonSnapshot } from './archon';
import { evaluateRecommendation } from './recommendation';
import { compareVaultChoicesWithSimc, SIM_PRESETS, type SimPreset } from './simcRunner';
import type { RecommendationResult, SimComparisonResult } from './types';

const token = process.env.DISCORD_BOT_TOKEN;

if (!token) {
  throw new Error('DISCORD_BOT_TOKEN is required.');
}

type PendingMode = 'awaiting-primary-mode' | 'awaiting-aoe-mode' | 'ready-to-sim';

interface ThreadSessionState {
  simcText: string;
  playerPlan: string;
  heuristicSummary: string;
  topLines: string[];
  pendingMode: PendingMode;
  lastChosenPresetKey?: SimPreset['key'];
  lastRecommendation?: RecommendationResult;
  lastSimComparisons?: SimComparisonResult[];
}

const STATE_PATH = process.env.VAULT_STATE_PATH || resolve(process.cwd(), 'runtime/thread-state.json');
const threadState = new Map<string, ThreadSessionState>();
let stateLoaded = false;

function logInfo(message: string, extra?: Record<string, unknown>) {
  if (extra) {
    console.log(`[VaultAdvisor] ${message}`, extra);
    return;
  }
  console.log(`[VaultAdvisor] ${message}`);
}

async function ensureStateLoaded() {
  if (stateLoaded) return;
  stateLoaded = true;

  try {
    const raw = await readFile(STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, ThreadSessionState>;
    for (const [threadId, value] of Object.entries(parsed)) {
      threadState.set(threadId, value);
    }
    logInfo('Loaded thread state from disk', { threadCount: threadState.size });
  } catch {
    logInfo('No prior thread state loaded, starting fresh');
  }
}

async function persistThreadState() {
  await mkdir(dirname(STATE_PATH), { recursive: true });
  const payload = Object.fromEntries(threadState.entries());
  await writeFile(STATE_PATH, JSON.stringify(payload, null, 2), 'utf8');
}

async function setThreadState(threadId: string, state: ThreadSessionState) {
  threadState.set(threadId, state);
  await persistThreadState();
}

function sanitiseSimcText(rawText: string): string | undefined {
  const lines = rawText.split(/\r?\n/);
  const hasTranscriptNoise = lines.some((line) => {
    const trimmed = line.trim();
    return /^VaultAdvisor/i.test(trimmed)
      || /^APP$/i.test(trimmed)
      || /^message\.txt$/i.test(trimmed)
      || /^vault-analysis\.json$/i.test(trimmed)
      || /^\d+\s*KB$/i.test(trimmed)
      || /^[—-]\s*\d{1,2}:\d{2}$/.test(trimmed)
      || /^Running\s+/i.test(trimmed)
      || /^Sim update/i.test(trimmed)
      || /^WoW Vault Advisor$/i.test(trimmed)
      || /^Reply with one of these/i.test(trimmed)
      || /^I will only run sims/i.test(trimmed)
      || /^Choice\s+\d+/i.test(trimmed)
      || /^@/.test(trimmed);
  });

  if (hasTranscriptNoise) return undefined;

  const startIndex = lines.findIndex((line) => {
    const trimmed = line.trim();
    return /^# .*SimC/i.test(trimmed) || /^[a-z_]+="?.*"?$/i.test(trimmed);
  });

  if (startIndex === -1) return undefined;

  const candidateLines: string[] = [];
  for (const line of lines.slice(startIndex)) {
    const trimmed = line.trim();
    if (!trimmed) {
      candidateLines.push('');
      continue;
    }

    if (trimmed.startsWith('{') || trimmed.startsWith('"parsed"') || trimmed.startsWith('"summary"')) {
      break;
    }

    candidateLines.push(line);
  }

  const cleaned = candidateLines.join('\n').trim();
  if (!/^[a-z_]+="?.*"?/m.test(cleaned) && !/^# .*SimC/m.test(cleaned) && !/^talents=/m.test(cleaned)) {
    return undefined;
  }

  return cleaned;
}

function extractSimcText(messageText: string): string | undefined {
  const fenced = messageText.match(/```(?:simc|txt)?\n([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return sanitiseSimcText(fenced[1].trim());

  return sanitiseSimcText(messageText);
}

function isLikelySimcAttachment(attachment: Attachment): boolean {
  const name = (attachment.name || '').toLowerCase();
  const contentType = (attachment.contentType || '').toLowerCase();
  return name.endsWith('.simc')
    || name.endsWith('.txt')
    || contentType.startsWith('text/')
    || name.includes('sim')
    || name === 'message.txt';
}

async function extractSimcFromAttachments(message: Message): Promise<string | undefined> {
  for (const attachment of message.attachments.values()) {
    if (!isLikelySimcAttachment(attachment) || !attachment.url) continue;

    try {
      const response = await fetch(attachment.url);
      if (!response.ok) continue;
      const text = await response.text();
      const extracted = extractSimcText(text);
      if (extracted) return extracted;
      if (/^[a-z_]+="?.*"?/m.test(text) || /^talents=/m.test(text) || /^# .*SimC/m.test(text)) {
        return text.trim();
      }
    } catch (error) {
      console.error(`Failed to read attachment ${attachment.name}:`, error);
    }
  }

  return undefined;
}

function extractPlan(messageText: string): string {
  const planMatch = messageText.match(/plan\s*:\s*(.+)$/im);
  return planMatch?.[1]?.trim() || 'Mythic+ focus';
}

function inferThreadTitle(message: Message, simcText: string): string {
  const nameMatch = simcText.match(/^[a-z_]+="([^"]+)"/m);
  const specMatch = simcText.match(/^spec=(.+)$/m);
  const name = nameMatch?.[1]?.trim() || message.member?.displayName || message.author.displayName || message.author.username;
  const spec = specMatch?.[1]?.trim();
  return spec ? `${name} | ${spec} vault analysis` : `${name} | vault analysis`;
}

function emphasiseItemNames(text: string): string {
  return text.replace(/([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)+)/g, (match) => `**${match.toUpperCase()}**`);
}

function emphasiseKeyInfo(text: string): string {
  return text
    .replace(/([+-]?\d+\s+item levels?)/gi, '**$1**')
    .replace(/([+-]?\d+(?:\.\d+)?\s*DPS)/gi, '**$1**')
    .replace(/([+-]?\d+(?:\.\d+)?%)/gi, '**$1**')
    .replace(/(choice\s+\d+)/gi, '**$1**')
    .replace(/(immediate upgrade|immediate downgrade|sidegrade|plan context|sim mode|mode|parse confidence)/gi, '**$1**');
}

function formatTopLines(result: RecommendationResult): string[] {
  return result.bestChoice
    ? [
        ...result.bestChoice.reasons.immediateUpgrade,
        ...result.bestChoice.reasons.planAware,
        ...result.bestChoice.reasons.futureValue,
      ].slice(0, 5)
    : [];
}

function formatParseLayer(result: RecommendationResult): string[] {
  const parsed = result.parsed;
  const choiceLines = parsed.weeklyRewardChoices.slice(0, 8).map((choice) => {
    const item = choice.item;
    return `- **Choice ${choice.index}**: ${item.itemName || 'Unknown item'}${typeof item.itemLevel === 'number' ? ` (**${item.itemLevel}**)` : ''} in **${item.normalizedSlot || item.slot}**`;
  });

  const lines = [
    '## Input snapshot',
    `Character: **${parsed.character.name || 'Unknown'}** | Spec: **${(parsed.character.spec || 'unknown').toUpperCase()}**`,
    `Weekly vault choices parsed: **${parsed.weeklyRewardChoices.length}**`,
    `Parse confidence: **${parsed.parseConfidence.toUpperCase()}**`,
  ];

  if (parsed.warnings.length) {
    lines.push('Warnings:');
    lines.push(...parsed.warnings.map((warning) => `- ${warning}`));
  }

  if (choiceLines.length) {
    lines.push('', 'Parsed choices:');
    lines.push(...choiceLines);
  }

  return lines;
}

function formatHeuristicPrompt(result: RecommendationResult, playerPlan: string): string {
  const topLines = formatTopLines(result);
  const lines = [
    '## WoW Vault Advisor',
    ...formatParseLayer(result),
    '',
    '## Advisor snapshot',
    emphasiseKeyInfo(emphasiseItemNames(result.summary)),
    '',
    emphasiseKeyInfo(`Plan context: ${playerPlan}`),
  ];

  if (topLines.length) {
    lines.push('', 'Quick heuristic view:');
    lines.push(...topLines.map((line) => `- ${emphasiseKeyInfo(emphasiseItemNames(line))}`));
  }

  lines.push(
    '',
    'Reply with one of these to choose the sim mode:',
    '- **ST**',
    '- **AOE**',
    '',
    'I will only run sims after you choose a mode.',
  );

  return lines.join('\n');
}

function formatAoePrompt(): string {
  return [
    '## AoE mode',
    'Choose one:',
    '- **AOE 5**',
    '- **AOE 10**',
  ].join('\n');
}

function parseThreadModeChoice(messageText: string): 'st' | 'aoe' | 'aoe5' | 'aoe10' | undefined {
  const lower = messageText.toLowerCase();
  if (/\baoe\s*10\b|\b10\s*target\b|\b10-target\b/.test(lower)) return 'aoe10';
  if (/\baoe\s*5\b|\b5\s*target\b|\b5-target\b/.test(lower)) return 'aoe5';
  if (/\baoe\b/.test(lower)) return 'aoe';
  if (/\bst\b|single target|single-target/.test(lower)) return 'st';
  return undefined;
}

function isLikelyAdvisoryQuestion(messageText: string): boolean {
  const lower = messageText.toLowerCase();
  return [
    'bis', 'best in slot', 'better', 'pick', 'gloves', 'hands', 'gaze', 'trinket',
    'catalyst', 'tier', 'set', 'upgrade', 'myth track', 'myth-track', 'max upgrade',
    'worth', 'should i', 'is it', 'for m+', 'for mythic+', 'for aoe', 'for st'
  ].some((token) => lower.includes(token));
}

function buildAdvisoryAnswer(question: string, state: ThreadSessionState): string {
  const lines = ['## Vault advisor'];
  const lower = question.toLowerCase();
  const simLeader = state.lastSimComparisons?.[0];
  const recommendation = state.lastRecommendation?.bestChoice;

  if (state.lastRecommendation) {
    lines.push(`Parse confidence: **${state.lastRecommendation.parsed.parseConfidence.toUpperCase()}**.`);
  }

  if (simLeader?.choiceName) {
    lines.push(`Current sim leader: **${simLeader.choiceName.toUpperCase()}** in **${(state.lastChosenPresetKey || 'unknown').toUpperCase()}**.`);
    if (typeof simLeader.dpsDelta === 'number' && typeof simLeader.percentDelta === 'number') {
      lines.push(`Sim gain: **${simLeader.dpsDelta >= 0 ? '+' : ''}${simLeader.dpsDelta.toFixed(0)} DPS** (**${simLeader.percentDelta >= 0 ? '+' : ''}${simLeader.percentDelta.toFixed(2)}%**).`);
    }
  } else if (recommendation?.choice.item.itemName) {
    lines.push(`Current best pick from heuristic data: **${recommendation.choice.item.itemName.toUpperCase()}**.`);
  }

  if (lower.includes('gaze') || lower.includes('trinket')) {
    const gaze = state.lastRecommendation?.rankedChoices.find((entry) => (entry.choice.item.itemName || '').toLowerCase().includes('gaze of the alnseer'));
    const gazeSim = state.lastSimComparisons?.find((entry) => (entry.choiceName || '').toLowerCase().includes('gaze of the alnseer'));
    if (gazeSim) {
      lines.push(`**GAZE OF THE ALNSEER** sim result: ${typeof gazeSim.dpsDelta === 'number' ? `**${gazeSim.dpsDelta >= 0 ? '+' : ''}${gazeSim.dpsDelta.toFixed(0)} DPS**` : 'no DPS delta'}${typeof gazeSim.percentDelta === 'number' ? ` (**${gazeSim.percentDelta >= 0 ? '+' : ''}${gazeSim.percentDelta.toFixed(2)}%**)` : ''}.`);
    } else if (gaze) {
      lines.push('**GAZE OF THE ALNSEER** did not surface as the leading simmed option in the last run.');
    }
  }

  if (lower.includes('bis') || lower.includes('best in slot')) {
    lines.push('From the current stored evidence, this does not look like a proven BiS item for your present setup.');
  }

  if (lower.includes('catalyst') || lower.includes('tier') || lower.includes('set')) {
    lines.push('Catalyst and tier logic currently favour strong tier-slot upgrades, especially when they are already winning or near-winning in sims.');
  }

  if (lower.includes('upgrade') || lower.includes('myth track') || lower.includes('myth-track') || lower.includes('max')) {
    lines.push('If you intend to push the item to max myth track, future-value matters more, so tier-slot winners get extra weight over flatter sidegrades.');
  }

  if (simLeader?.choiceName && simLeader.choiceName.toLowerCase().includes('handwraps')) {
    lines.push('Based on the current stored evidence, the gloves remain the strongest recommendation.');
  }

  lines.push('', 'If you want, I can still run another preset now: **ST**, **AOE 5**, or **AOE 10**.');
  return lines.join('\n');
}

function formatFollowUpAnswer(state: ThreadSessionState): string {
  const lines = [
    '## Follow-up context',
    `Current plan: **${state.playerPlan.toUpperCase()}**`,
    `Last chosen sim mode: **${(state.lastChosenPresetKey || 'not selected yet').toUpperCase()}**`,
    '',
    `Current heuristic leader: ${emphasiseKeyInfo(emphasiseItemNames(state.heuristicSummary))}`,
  ];

  if (state.lastRecommendation) {
    lines.push(`Parse confidence: **${state.lastRecommendation.parsed.parseConfidence.toUpperCase()}**`);
  }

  if (state.topLines.length) {
    lines.push('', 'Why it stands out:');
    lines.push(...state.topLines.map((line) => `- ${emphasiseKeyInfo(emphasiseItemNames(line))}`));
  }

  lines.push('', 'If you want a different sim run, reply with **ST**, **AOE**, **AOE 5**, or **AOE 10**.');
  return lines.join('\n');
}

async function runChosenSim(targetMessage: Message, state: ThreadSessionState, preset: SimPreset) {
  state.lastChosenPresetKey = preset.key;
  await setThreadState(targetMessage.channel.id, state);
  logInfo('Running chosen sim preset', { threadId: targetMessage.channel.id, preset: preset.key });
  await targetMessage.channel.sendTyping();
  await targetMessage.reply(`Running **${preset.label.toUpperCase()}** sims now. Quick heuristic leader was: ${emphasiseKeyInfo(emphasiseItemNames(state.heuristicSummary))}`);

  const result = evaluateRecommendation({
    simcText: state.simcText,
    playerPlan: state.playerPlan,
    archonData: embeddedArchonSnapshot,
  });

  const simComparisons = await compareVaultChoicesWithSimc(state.simcText, result, preset).catch((error) => {
    console.error('Local SimC comparison failed:', error);
    return [];
  });

  result.simComparisons = simComparisons;
  state.lastRecommendation = result;
  state.lastSimComparisons = simComparisons;
  await setThreadState(targetMessage.channel.id, state);

  const payload = Buffer.from(JSON.stringify(result, null, 2), 'utf8');
  const attachment = new AttachmentBuilder(payload, { name: 'vault-analysis.json' });

  const simHeader = [
    '## Sim result',
    `Mode: **${preset.label.toUpperCase()}**`,
    `Parse confidence: **${result.parsed.parseConfidence.toUpperCase()}**`,
  ];

  if (!simComparisons.length) {
    await targetMessage.channel.send({
      content: [...simHeader, 'No sim comparison results were produced.'].join('\n'),
      files: [attachment],
    });
    return;
  }

  const simLines = simComparisons
    .filter((entry) => typeof entry.simmedDps === 'number' || entry.error)
    .slice(0, 3)
    .map((entry) => {
      if (entry.error) return emphasiseKeyInfo(`Choice ${entry.choiceIndex}: sim unavailable, ${entry.error}`);
      const delta = typeof entry.dpsDelta === 'number' ? `${entry.dpsDelta >= 0 ? '+' : ''}${entry.dpsDelta.toFixed(0)} DPS` : 'delta unavailable';
      const pct = typeof entry.percentDelta === 'number' ? ` (${entry.percentDelta >= 0 ? '+' : ''}${entry.percentDelta.toFixed(2)}%)` : '';
      const choiceName = entry.choiceName ? ` **${entry.choiceName.toUpperCase()}**` : '';
      return emphasiseKeyInfo(`Choice ${entry.choiceIndex}${choiceName}: ${delta}${pct}`);
    });

  const advisorFooter = result.bestChoice?.choice.item.itemName
    ? `Advisor take: **${result.bestChoice.choice.item.itemName.toUpperCase()}** is the current best blend of immediate gain and longer-term value.`
    : 'Advisor take: no best item could be determined confidently yet.';

  await targetMessage.channel.send({
    content: [...simHeader, ...simLines, '', advisorFooter].join('\n'),
    files: [attachment],
  });
}

async function ensureAnalysisThread(message: Message, simcText: string) {
  if (message.channel.isThread()) return message.channel;
  if (message.channel.type !== ChannelType.GuildText) return null;

  const textChannel = message.channel as TextChannel;

  try {
    const thread = await textChannel.threads.create({
      name: inferThreadTitle(message, simcText).slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      startMessage: message,
      reason: 'WoW vault analysis thread',
    });

    return thread;
  } catch (error) {
    const code = (error as { code?: number })?.code;
    if (code === 160004) {
      const existing = textChannel.threads.cache.find((thread) => thread.id === message.id || (thread.parentId === textChannel.id && thread.name.includes((message.member?.displayName || message.author.username).slice(0, 20))));
      if (existing) return existing;

      const fetchedActive = await textChannel.threads.fetchActive();
      const activeMatch = fetchedActive.threads.find((thread) => thread.id === message.id || thread.name.includes((message.member?.displayName || message.author.username).slice(0, 20)));
      if (activeMatch) return activeMatch;
    }

    throw error;
  }
}

async function handleInitialImport(targetMessage: Message, simcText: string, playerPlan: string) {
  logInfo('Handling initial SimC import', { threadId: targetMessage.channel.id });
  const result = evaluateRecommendation({
    simcText,
    playerPlan,
    archonData: embeddedArchonSnapshot,
  });

  const topLines = formatTopLines(result);
  await setThreadState(targetMessage.channel.id, {
    simcText,
    playerPlan,
    heuristicSummary: result.summary,
    topLines,
    pendingMode: 'awaiting-primary-mode',
    lastChosenPresetKey: undefined,
    lastRecommendation: result,
    lastSimComparisons: undefined,
  });

  const payload = Buffer.from(JSON.stringify(result, null, 2), 'utf8');
  const attachment = new AttachmentBuilder(payload, { name: 'vault-analysis.json' });

  await targetMessage.reply({
    content: formatHeuristicPrompt(result, playerPlan),
    files: [attachment],
  });
}

async function startBot() {
  await ensureStateLoaded();

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel],
  });

  client.once(Events.ClientReady, (readyClient) => {
    logInfo(`Discord bot ready as ${readyClient.user.tag}`);
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;

    logInfo('Received message', {
      channelId: message.channel.id,
      isThread: message.channel.isThread(),
      hasAttachments: message.attachments.size > 0,
      contentPreview: message.content.slice(0, 80),
    });

    const isThread = message.channel.isThread();
    const mentioned = message.mentions.has(client.user!.id);
    const inlineSimcText = extractSimcText(message.content);
    const attachmentSimcText = inlineSimcText ? undefined : await extractSimcFromAttachments(message);
    const simcText = inlineSimcText || attachmentSimcText;
    const playerPlan = extractPlan(message.content);

    try {
      if (isThread) {
        const state = threadState.get(message.channel.id);
        logInfo('Thread message state lookup', {
          threadId: message.channel.id,
          hasState: Boolean(state),
          hasSimcText: Boolean(simcText),
        });

        if (simcText) {
          await handleInitialImport(message, simcText, playerPlan);
          return;
        }

        if (!state) {
          logInfo('Ignoring thread message because no state found', { threadId: message.channel.id });
          return;
        }

        const choice = parseThreadModeChoice(message.content);
        logInfo('Parsed thread mode choice', { threadId: message.channel.id, choice, pendingMode: state.pendingMode });
        if (!choice) {
          if (isLikelyAdvisoryQuestion(message.content)) {
            await message.reply(buildAdvisoryAnswer(message.content, state));
            return;
          }
          await message.reply(formatFollowUpAnswer(state));
          return;
        }

        if (state.pendingMode === 'awaiting-primary-mode') {
          if (choice === 'st') {
            state.pendingMode = 'ready-to-sim';
            await setThreadState(message.channel.id, state);
            await runChosenSim(message, state, SIM_PRESETS.st);
            return;
          }

          if (choice === 'aoe') {
            state.pendingMode = 'awaiting-aoe-mode';
            await setThreadState(message.channel.id, state);
            await message.reply(formatAoePrompt());
            return;
          }

          if (choice === 'aoe5' || choice === 'aoe10') {
            state.pendingMode = 'ready-to-sim';
            await setThreadState(message.channel.id, state);
            await runChosenSim(message, state, choice === 'aoe5' ? SIM_PRESETS.aoe5 : SIM_PRESETS.aoe10);
            return;
          }
        }

        if (state.pendingMode === 'awaiting-aoe-mode') {
          if (choice === 'aoe5' || choice === 'aoe10') {
            state.pendingMode = 'ready-to-sim';
            await setThreadState(message.channel.id, state);
            await runChosenSim(message, state, choice === 'aoe5' ? SIM_PRESETS.aoe5 : SIM_PRESETS.aoe10);
            return;
          }
        }

        if (state.pendingMode === 'ready-to-sim') {
          await runChosenSim(message, state, choice === 'aoe5' ? SIM_PRESETS.aoe5 : choice === 'aoe10' ? SIM_PRESETS.aoe10 : choice === 'aoe' ? SIM_PRESETS.aoe5 : SIM_PRESETS.st);
        }

        return;
      }

      if (!mentioned) {
        logInfo('Ignoring non-thread message due to missing mention');
        return;
      }

      if (!simcText) {
        await message.reply('I could not safely parse that as a clean SimC export. Please send the raw SimC file or paste only the SimC text, not a Discord transcript or copied bot output.');
        return;
      }

      const thread = await ensureAnalysisThread(message, simcText);
      if (!thread) {
        await message.reply('I found SimC text, but I could not create a thread here. Try again in a normal text channel or start a thread manually.');
        return;
      }

      await message.reply(`Started a thread for this analysis: ${thread.toString()}`);
      await thread.send(`Analysing ${message.author} here so the main channel stays clean.`);

      const starterMessage = await thread.send({
        content: `Imported SimC from ${message.author}. Preparing quick heuristic review now...`,
      });

      await handleInitialImport(starterMessage, simcText, playerPlan);
    } catch (error) {
      console.error(error);
      await message.reply('I hit an analysis error. Send the SimC export again and I’ll retry after we inspect the parser/runtime.');
    }
  });

  await client.login(token);
}

startBot().catch((error) => {
  console.error(error);
  process.exit(1);
});
