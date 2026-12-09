// PreToolUse (Bash|PowerShell): hält gefährliche Befehle auf, auch alles, was die echten Pilot-Daten
// berührt, und prüft vor einem Commit die vorgemerkten Änderungen auf Geheimnisse. Exit 2 = blockieren.
import { spawnSync } from 'node:child_process';
import {
  readInput,
  projectDir,
  reject,
  findSecrets,
  sessionInPilotCopy,
  PILOT_NAME,
  BACKUP_DIR_NAME,
  DUMP_FILE,
  PILOT_ONLY_SIRAT,
} from './lib.mjs';

const input = readInput();
const cmd = String((input.tool_input || {}).command || '');
if (!cmd) process.exit(0);
const findings = [];

if (/\bgit\b[^|;&]*\b(commit|push|merge|rebase)\b[^|;&]*--no-verify/i.test(cmd)) {
  findings.push('--no-verify umgeht die Prüfungen. Ursache beheben statt Hooks überspringen (rules/git.md).');
}
if (/\bgit\b[^|;&]*\bpush\b[^|;&]*(--force(?!-with-lease)|\s-f\b)/i.test(cmd)) {
  findings.push('git push --force ist gesperrt. Wenn es wirklich nötig ist, macht Sirat das selbst.');
}
if (/\bgit\b[^|;&]*\b(reset\s+--hard|clean\s+-[a-z]*f)/i.test(cmd)) {
  findings.push('Dieser Befehl verwirft Arbeit unwiederbringlich. Erst Sirat fragen.');
}
if (/\b(update|delete\s+from|truncate(\s+table)?|drop\s+table(\s+if\s+exists)?)\s+("?public"?\.)?"?order_events"?\b/i.test(cmd)) {
  findings.push('order_events ist unveränderlich (GoBD-Audit-Trail) — auch nicht per Kommandozeile ändern.');
}
if (/\b(drizzle-kit\s+push|db:push)\b/i.test(cmd)) {
  findings.push('drizzle-kit push ändert das Schema ohne Migration. Immer eine Migration erzeugen und einchecken.');
}
if (/\b(drop\s+database|dropdb)\b/i.test(cmd)) {
  findings.push('Datenbank löschen: nur durch Sirat.');
}

// Docker-Speicher löschen kann die echte Pilot-Karte vernichten, egal aus welchem Ordner. Der Hook sieht
// nur den Befehl des Agenten, nicht die Kindprozesse: `pnpm db:reset` (intern `docker compose down -v`)
// bleibt erlaubt, die Werkzeug-Tests unter tools/pilot-db und tools/db-guard rufen Ersatz-Docker auf.
const dockerDeletesStorage =
  /\bdocker\b[^|;&\n]*\bvolume\s+(?:rm|remove|prune)\b/i.test(cmd) ||
  /\bdocker\b[^|;&\n]*\bsystem\s+prune\b[^|;&\n]*\s--volumes\b/i.test(cmd) ||
  /\bdocker(?:-compose\b|\b[^|;&\n]*\bcompose\b)[^|;&\n]*\bdown\b[^|;&\n]*\s(?:--volumes\b|-[a-z]*v)/i.test(cmd);
if (dockerDeletesStorage) {
  findings.push('Docker-Speicher löschen (volume rm/prune, system prune --volumes, compose down -v): nur durch Sirat — das könnte die echte Pilot-Karte löschen. In der Entwicklung `pnpm db:reset` oder `pnpm db:down` nehmen.');
}

// Pilot-Kopie und Sicherungen (lib.mjs, docs/entwicklung.md §9): jeder Befehl, der sie nennt, ist gesperrt —
// auch Proben mit `fluvo-pilot` im Projektnamen; Proben nehmen deshalb einen Namen ohne „fluvo-pilot".
// Der Sicherungsordner hat keinen festen Namen, daher auch kein Auflösen von FLOVU_BACKUP_DIR — und
// dauerhaft auch nicht unter dem alten Namen FLUVO_BACKUP_DIR, den eine alte Umgebungsdatei noch trägt
// (ADR 0063).
const backupDirVariable = /\$\{?FL(?:UVO|OVU)_BACKUP_DIR\b|\$env:FL(?:UVO|OVU)_BACKUP_DIR\b|%FL(?:UVO|OVU)_BACKUP_DIR%/i;
if (sessionInPilotCopy(input) || PILOT_NAME.test(cmd) || BACKUP_DIR_NAME.test(cmd) || DUMP_FILE.test(cmd) || backupDirVariable.test(cmd)) {
  findings.push(PILOT_ONLY_SIRAT);
}

// Business Brain: von hier aus nur lesen
if (/Business_Brain/i.test(cmd)) {
  const writes =
    /(^|[\s;&|(])(rm|mv|cp|touch|mkdir|rmdir|tee|sed\s+-i|truncate|del|move|copy|ren|rename)\s/i.test(cmd) ||
    /\b(Remove-Item|Move-Item|Copy-Item|Rename-Item|New-Item|Set-Content|Add-Content|Out-File|Clear-Content)\b/i.test(cmd) ||
    /(^|[^0-9&>])>{1,2}\s*["']?[^\s"']*Business_Brain/i.test(cmd) ||
    /\bgit\b[^|;&]*\b(commit|add|reset|checkout|restore|clean|stash|push|merge|rebase)\b/i.test(cmd);
  if (writes) findings.push('Dieser Befehl würde den Business Brain verändern. Aus dem flovu-Repo wird er nur gelesen — Änderungen als Auftrag für Sirat formulieren.');
}

// Vor einem Commit: vorgemerkte Änderungen auf Geheimnisse und .env-Dateien prüfen
if (/\bgit\b[^|;&]*\bcommit\b/i.test(cmd) && !findings.length) {
  const cwd = projectDir(input);
  const names = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd, encoding: 'utf8' }).stdout || '';
  for (const n of names.split(/\r?\n/).filter(Boolean)) {
    if (/(^|\/)\.env(\.(?!example$)[\w.-]+)?$/.test(n)) findings.push(`${n} ist zum Commit vorgemerkt. .env-Dateien gehören nicht ins Repo.`);
    if (/\.(wav|mp3|ogg|m4a|flac|webm)$/i.test(n)) findings.push(`${n}: Audiodateien gehören nicht ins Repo (kein Audio speichern).`);
  }
  // `commit -a` nimmt auch nicht vorgemerkte Änderungen getrackter Dateien mit.
  const all = /\bcommit\b[^|;&]*\s(?:--all\b|-(?!-)[a-zA-Z]*a)/.test(cmd);
  for (const args of all ? [['--cached'], []] : [['--cached']]) {
    const result = spawnSync('git', ['diff', ...args, '-U0'], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    // Ohne lesbaren Diff kein Urteil — lieber blockieren als ungeprüft durchlassen.
    if (result.error || result.status !== 0) {
      findings.push(`Die Änderungen ließen sich nicht auf Geheimnisse prüfen (git diff ${args.join(' ')}: ${result.error?.message || 'Exit ' + result.status}).`);
      continue;
    }
    const added = result.stdout.split(/\r?\n/).filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');
    for (const name of findSecrets(added)) findings.push(`${name} in den Änderungen für diesen Commit erkannt. Entfernen, Schlüssel beim Anbieter erneuern.`);
  }
}

if (findings.length) reject('Befehl blockiert', findings);
