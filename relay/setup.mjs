// Deploys the relay and stores its token. The token is written to relay-token.txt, never printed.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const wrangler = (args, options = {}) => {
  const result = spawnSync(`npx --yes wrangler@latest ${args}`, { shell: true, stdio: 'inherit', ...options });
  if (result.status !== 0) { console.error(`\nStopped at: wrangler ${args}`); process.exit(1); }
};

wrangler('login');
wrangler('deploy');
const token = existsSync('relay-token.txt') ? readFileSync('relay-token.txt', 'utf8').trim() : randomBytes(32).toString('hex');
writeFileSync('relay-token.txt', token, { mode: 0o600 });
wrangler('secret put RELAY_TOKEN', { input: token, stdio: ['pipe', 'inherit', 'inherit'] });
console.log('\nDone. Copy the workers.dev URL above, and open relay-token.txt for the token.');
