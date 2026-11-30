import { readFileSync } from 'node:fs';
import { runLocalSimc } from '../src/simcRunner.ts';

async function main() {
  const simcText = readFileSync(new URL('../examples/demonology-real-export.simc', import.meta.url), 'utf8');
  const result = await runLocalSimc({ simcText, iterations: 300, desiredTargets: 1, fightStyle: 'Patchwerk' });
  console.log(JSON.stringify({ meanDps: result.meanDps, stdout: result.stdout.slice(0, 4000), stderr: result.stderr }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
