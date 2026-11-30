import { readFileSync } from 'node:fs';
import { compareVaultChoicesWithSimc } from '../src/simcRunner.ts';

async function main() {
  const simcText = readFileSync(new URL('../examples/sample.simc', import.meta.url), 'utf8');
  const result = await compareVaultChoicesWithSimc(simcText);
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
