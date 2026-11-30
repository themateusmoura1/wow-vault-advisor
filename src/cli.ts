import { readFileSync } from 'node:fs';
import { embeddedArchonSnapshot } from './archon';
import { evaluateRecommendation } from './recommendation';

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const planFlagIndex = args.findIndex((arg) => arg === '--plan');
  const plan = planFlagIndex >= 0 ? args[planFlagIndex + 1] ?? '' : '';
  const pathArg = args.find((arg, index) => arg !== '--plan' && index !== planFlagIndex + 1);

  const simcText = pathArg ? readFileSync(pathArg, 'utf8') : await readStdin();
  const result = evaluateRecommendation({ simcText, playerPlan: plan, archonData: embeddedArchonSnapshot });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
