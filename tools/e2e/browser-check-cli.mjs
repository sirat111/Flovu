// `node tools/e2e/browser-check-cli.mjs` — läuft in `pnpm test:e2e` vor `playwright test` und bricht
// mit Exit-Code 1 ab, wenn der Test-Browser fehlt oder nicht startet.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';
import { checkBrowser } from './browser-check.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const LAUNCH_TIMEOUT_MS = 30_000;

const require = createRequire(import.meta.url);
const { version } = JSON.parse(
  readFileSync(require.resolve('@playwright/test/package.json'), 'utf8'),
);
const { chromium } = await import('@playwright/test');
const result = await checkBrowser({
  launch: () => chromium.launch({ timeout: LAUNCH_TIMEOUT_MS }),
  version,
  homeDir: homedir(),
});
if (!result.ok) {
  process.stderr.write(`\n${result.message}\n\n`);
  process.exitCode = 1;
}
