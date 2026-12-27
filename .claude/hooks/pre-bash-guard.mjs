// PreToolUse (Bash|PowerShell): hält gefährliche Befehle auf, auch alles, was die echten Pilot-Daten
// berührt, und prüft vor einem Commit die vorgemerkten Änderungen auf Geheimnisse. Exit 2 = blockieren.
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
  ENV_ONLY_SIRAT,
  isEnvFile,
} from './lib.mjs';
import { deleteFindings } from './lib/delete-safety.mjs';
import { forbiddenFile } from './lib/forbidden-content.mjs';
import { gitFindings, pendingCommits } from './lib/git-safety.mjs';
import { parseCommand } from './lib/shell-command.mjs';

const input = readInput();
const cmd = String((input.tool_input || {}).command || '');
if (!cmd) process.exit(0);
const calls = parseCommand(cmd, input.cwd || projectDir(input), input.tool_name === 'PowerShell');
const findings = [...gitFindings(calls), ...deleteFindings(calls, projectDir(input))];
// Suchen, Commit-Nachrichten und Texte für GitHub nennen gesperrte Befehle nur, sie führen sie nicht aus.
const onlyMentions =
  calls.length > 0 &&
  calls.every(({ name }) => ['git', 'gh', 'grep', 'rg', 'cd', 'set-location'].includes(name));

if (
  !onlyMentions &&
  /\b(?:(?:update|delete\s+from)\s+(?:only\s+)?(?:"?public"?\.)?"?|(?:truncate|drop\s+table)\b[^;]*\b)order_events\b/i.test(
    cmd,
  )
) {
  findings.push(
    'order_events ist unveränderlich (GoBD-Audit-Trail) — auch nicht per Kommandozeile ändern.',
  );
}
if (!onlyMentions && /\bdisable\s+trigger\b|\bsession_replication_role\b/i.test(cmd)) {
  findings.push(
    'Das schaltet den Schutz der Datenbank ab (Trigger hüten den Audit-Trail). Nur durch Sirat.',
  );
}
if (!onlyMentions && /\b(drizzle-kit\s+push|db:push)\b/i.test(cmd)) {
  findings.push(
    'drizzle-kit push ändert das Schema ohne Migration. Immer eine Migration erzeugen und einchecken.',
  );
}
if (!onlyMentions && /\b(drop\s+database|dropdb|drop\s+schema\b[^;]*\bcascade)\b/i.test(cmd)) {
  findings.push('Datenbank löschen: nur durch Sirat.');
}

// Docker-Speicher löschen kann die echte Pilot-Karte vernichten, egal aus welchem Ordner. Der Hook sieht
// nur den Befehl des Agenten, nicht die Kindprozesse: `pnpm db:reset` (intern `docker compose down -v`)
// bleibt erlaubt, die Werkzeug-Tests unter tools/pilot-db und tools/db-guard rufen Ersatz-Docker auf.
const dockerDeletesStorage =
  /\bdocker\b[^|;&\n]*\bvolume\s+(?:rm|remove|prune)\b/i.test(cmd) ||
  /\bdocker\b[^|;&\n]*\bsystem\s+prune\b[^|;&\n]*\s--volumes\b/i.test(cmd) ||
  /\bdocker(?:-compose\b|\b[^|;&\n]*\bcompose\b)[^|;&\n]*\bdown\b[^|;&\n]*\s(?:--volumes\b|-[a-z]*v)/i.test(
    cmd,
  );
if (!onlyMentions && dockerDeletesStorage) {
  findings.push(
    'Docker-Speicher löschen (volume rm/prune, system prune --volumes, compose down -v): nur durch Sirat — das könnte die echte Pilot-Karte löschen. In der Entwicklung `pnpm db:reset` oder `pnpm db:down` nehmen.',
  );
}

// Pilot-Kopie und Sicherungen (lib.mjs, docs/entwicklung.md §9): jeder Befehl, der sie nennt, ist gesperrt —
// auch Proben mit `fluvo-pilot` im Projektnamen; Proben nehmen deshalb einen Namen ohne „fluvo-pilot".
// Der Sicherungsordner hat keinen festen Namen, daher auch kein Auflösen von FLOVU_BACKUP_DIR — und
// dauerhaft auch nicht unter dem alten Namen FLUVO_BACKUP_DIR, den eine alte Umgebungsdatei noch trägt
// (ADR 0063).
const backupDirVariable =
  /\$\{?FL(?:UVO|OVU)_BACKUP_DIR\b|\$env:FL(?:UVO|OVU)_BACKUP_DIR\b|%FL(?:UVO|OVU)_BACKUP_DIR%/i;
if (
  sessionInPilotCopy(input) ||
  PILOT_NAME.test(cmd) ||
  BACKUP_DIR_NAME.test(cmd) ||
  DUMP_FILE.test(cmd) ||
  backupDirVariable.test(cmd)
) {
  findings.push(PILOT_ONLY_SIRAT);
}

// Business Brain: von hier aus nur lesen
if (/Business_Brain/i.test(cmd)) {
  const writes =
    /(^|[\s;&|(])(rm|mv|cp|touch|mkdir|rmdir|tee|sed\s+-i|truncate|del|move|copy|ren|rename)\s/i.test(
      cmd,
    ) ||
    /\b(Remove-Item|Move-Item|Copy-Item|Rename-Item|New-Item|Set-Content|Add-Content|Out-File|Clear-Content)\b/i.test(
      cmd,
    ) ||
    /(^|[^0-9&>])>{1,2}\s*["']?[^\s"']*Business_Brain/i.test(cmd) ||
    /\bgit\b[^|;&]*\b(commit|add|reset|checkout|restore|clean|stash|push|merge|rebase)\b/i.test(
      cmd,
    );
  if (writes)
    findings.push(
      'Dieser Befehl würde den Business Brain verändern. Aus dem flovu-Repo wird er nur gelesen — Änderungen als Auftrag für Sirat formulieren.',
    );
}

// Umgebungsdateien: lesen, kopieren und schreiben ist gesperrt, das Laden durch das Programm selbst nicht.
const READS_OR_WRITES = new Set(
  (
    'cat head tail less more bat sed awk grep egrep rg strings xxd od sort diff base64 cp mv tee source . type gc get-content sls ' +
    'select-string findstr copy cpi copy-item move mi move-item sc set-content ac add-content out-file'
  ).split(' '),
);
const SEARCHES = new Set(['grep', 'egrep', 'rg', 'sls', 'select-string', 'findstr']);
const touchesEnvFile = calls.some(({ name, args }) => {
  const paths = args.filter((arg) => !arg.startsWith('-'));
  const redirected = args.some((arg, i) => /^[<>]{1,2}$/.test(arg) && isEnvFile(args[i + 1]));
  return (
    redirected ||
    (READS_OR_WRITES.has(name) && paths.slice(SEARCHES.has(name) ? 1 : 0).some(isEnvFile))
  );
});
const scriptOpensEnvFile =
  /\b(?:read|open|write|load|append)\w*\s*\(\s*(['"])(?:[^'"]*[\\/])?\.env(?!\.example\b)[\w.-]*\1/i;
if (touchesEnvFile || (!onlyMentions && scriptOpensEnvFile.test(cmd)))
  findings.push(ENV_ONLY_SIRAT);

// Vor einem Commit: was er mitnimmt, auf Geheimnisse und verbotene Dateien prüfen
for (const { error, files, text } of findings.length ? [] : pendingCommits(calls)) {
  if (error) {
    findings.push(error);
    continue;
  }
  for (const file of new Set(files)) {
    const reason = forbiddenFile(file);
    if (reason !== null) findings.push(`${file} ginge in den Commit. ${reason}`);
  }
  for (const name of findSecrets(/** @type {string} */ (text)))
    findings.push(
      `${name} in den Änderungen für diesen Commit erkannt. Entfernen, Schlüssel beim Anbieter erneuern.`,
    );
}

if (findings.length) reject('Befehl blockiert', findings);
