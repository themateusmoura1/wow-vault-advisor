import './style.css';
import { evaluateRecommendation } from './recommendation';
import { sampleSimc } from './sampleSimc';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('App container not found.');
}

app.innerHTML = `
  <div class="shell">
    <header class="hero">
      <div>
        <p class="eyebrow">WoW Vault Advisor MVP</p>
        <h1>Paste a SimulationCraft export, then get a structured vault recommendation.</h1>
        <p class="sub">Now supports real-world commented SimC exports, saved loadout metadata, and slot-aware vault comparisons.</p>
      </div>
      <button id="load-sample" class="secondary">Load sample data</button>
    </header>

    <section class="panel inputs">
      <label>
        <span>SimulationCraft export</span>
        <textarea id="simc-input" spellcheck="false" placeholder="Paste SimC export text here..."></textarea>
      </label>

      <label>
        <span>Player plan / context (optional)</span>
        <textarea id="plan-input" rows="4" placeholder="Example: Raid progression first, but I still care about Mythic+ keys."></textarea>
      </label>

      <div class="actions">
        <button id="analyse">Analyse vault</button>
      </div>
    </section>

    <section class="panel outputs">
      <div class="summary-block">
        <h2>Recommendation</h2>
        <pre id="summary-output">Run an analysis to see the recommendation.</pre>
      </div>
      <div class="summary-block">
        <h2>Structured output</h2>
        <pre id="json-output"></pre>
      </div>
    </section>
  </div>
`;

const simcInput = document.querySelector<HTMLTextAreaElement>('#simc-input')!;
const planInput = document.querySelector<HTMLTextAreaElement>('#plan-input')!;
const summaryOutput = document.querySelector<HTMLElement>('#summary-output')!;
const jsonOutput = document.querySelector<HTMLElement>('#json-output')!;

function renderResult() {
  const result = evaluateRecommendation({
    simcText: simcInput.value,
    playerPlan: planInput.value,
  });

  const lines = [result.summary, ''];

  if (result.bestChoice) {
    lines.push(`Top score: ${result.bestChoice.score.toFixed(1)}`);
    lines.push('Immediate upgrade view:');
    lines.push(...result.bestChoice.reasons.immediateUpgrade.map((reason) => `- ${reason}`));
    lines.push('Plan-aware view:');
    lines.push(...result.bestChoice.reasons.planAware.map((reason) => `- ${reason}`));
    lines.push('Future-value view:');
    lines.push(...result.bestChoice.reasons.futureValue.map((reason) => `- ${reason}`));
    if (result.bestChoice.reasons.caveats.length) {
      lines.push('Caveats:');
      lines.push(...result.bestChoice.reasons.caveats.map((reason) => `- ${reason}`));
    }
  }

  lines.push('', `Equipped tier pieces detected: ${result.equippedTierCount}`);

  if (result.archonDataUsed) {
    lines.push(`Archon focus: ${result.archonDataUsed.focus}`);
    lines.push(`Preferred tier slots: ${result.archonDataUsed.preferredTierSlots.join(', ')}`);
  }

  if (result.parsed.warnings.length) {
    lines.push('', 'Warnings:');
    lines.push(...result.parsed.warnings.map((warning) => `- ${warning}`));
  }

  summaryOutput.textContent = lines.join('\n');
  jsonOutput.textContent = JSON.stringify(result, null, 2);
}

document.querySelector<HTMLButtonElement>('#analyse')!.addEventListener('click', renderResult);
document.querySelector<HTMLButtonElement>('#load-sample')!.addEventListener('click', () => {
  simcInput.value = sampleSimc;
  planInput.value = 'Raid progression first, but I also push Mythic+.';
  renderResult();
});

simcInput.value = sampleSimc;
planInput.value = 'Raid progression first, but I also push Mythic+.';
renderResult();
