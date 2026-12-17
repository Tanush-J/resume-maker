import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const required = [
  'AGENTS.md',
  'server/AGENTS.md',
  'vite-client/AGENTS.md',
  '.github/copilot-instructions.md',
  '.github/instructions/frontend.instructions.md',
  '.github/instructions/backend.instructions.md',
  '.github/instructions/tests.instructions.md',
  '.github/prompts/review-and-sync-agents.prompt.md',
];

const failures = [];
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) failures.push(`Missing required instruction file: ${file}`);
}

const rootInstructions = fs.existsSync(path.join(root, 'AGENTS.md'))
  ? fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8') : '';
if (!rootInstructions.includes('vite-client/') || !rootInstructions.includes('server/')) {
  failures.push('Root instructions must identify vite-client/ and server/ as active areas.');
}
if (!/FROZEN|frozen/.test(rootInstructions) || !rootInstructions.includes('client/')) {
  failures.push('Root instructions must mark client/ as frozen.');
}

const allScripts = new Set();
for (const manifest of ['server/package.json', 'vite-client/package.json']) {
  const manifestPath = path.join(root, manifest);
  if (!fs.existsSync(manifestPath)) {
    failures.push(`Missing package manifest: ${manifest}`);
    continue;
  }
  const scripts = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).scripts || {};
  Object.keys(scripts).forEach((script) => allScripts.add(script));
}
for (const match of rootInstructions.matchAll(/`(npm run [a-z:-]+|npm test|npm start|npm run dev)`/g)) {
  const command = match[1];
  const script = command.replace(/^npm run /, '').replace(/^npm /, '');
  if (script !== 'test' && script !== 'start' && !allScripts.has(script)) {
    failures.push(`Documented command script is missing: ${script}`);
  }
  if ((script === 'test' || script === 'start') && !allScripts.has(script)) {
    failures.push(`Documented command script is missing: ${script}`);
  }
}

for (const file of [
  '.github/instructions/frontend.instructions.md',
  '.github/instructions/backend.instructions.md',
  '.github/instructions/tests.instructions.md',
]) {
  const fullPath = path.join(root, file);
  if (!fs.existsSync(fullPath)) continue;
  const text = fs.readFileSync(fullPath, 'utf8');
  const match = text.match(/^---[\s\S]*?applyTo:\s*"([^"]+)"/);
  if (!match || !match[1].trim()) failures.push(`${file} has missing or empty applyTo frontmatter.`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('Agent instruction consistency check passed.');
