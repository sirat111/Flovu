// `pnpm backlog` zeigt die offenen Arbeitspakete nach Rang, `pnpm backlog --alle` auch die abgeschlossenen.
import { fileURLToPath } from 'node:url';
import { isOpen, readWorkPackages, renderTable } from './work-packages.mjs';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--alle')) {
  console.error('Aufruf: pnpm backlog [--alle]');
  process.exitCode = 2;
} else {
  const packages = readWorkPackages(fileURLToPath(new URL('../..', import.meta.url)));
  const open = packages.filter(isOpen);
  process.stdout.write(`${renderTable(args.includes('--alle') ? packages : open)}\n\n`);
  process.stdout.write(`${open.length} offen, ${packages.length - open.length} abgeschlossen.\n`);
}
