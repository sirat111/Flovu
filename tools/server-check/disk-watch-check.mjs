// Plattenwarnung auf dem Host (deploy/server/host): die Units für systemd und ihre Einrichtung durch
// setup-host.sh, statisch geprüft. Jede Funktion gibt eine Liste von Befunden zurück; leer heißt bestanden.
// Befunde nennen Unit und Schlüssel, nie einen Wert — eine Adresse in einer Unit wäre ein Geheimnis.

const SCRIPT = '/usr/local/bin/flovu-disk-watch';
const UNIT_DIR = '/etc/systemd/system';
const TRUE = new Set(['yes', 'true', 'on', '1']);
// Ein Lauf je Stunde: der Zeitraum der Prüfung beim Wächter.
const HOURLY = /^(?:hourly|(?:\*-\*-\*\s+)?\*:\d{1,2}(?::\d{1,2})?)$/;

/** Abschnitte einer Unit-Datei als { Abschnitt: { Schlüssel: [Werte] } }; Kommentare zählen nicht. */
function unitSections(text) {
  const sections = {};
  let current;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header !== null) {
      current = header[1];
      sections[current] ??= {};
      continue;
    }
    const match = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
    if (match === null || current === undefined) continue;
    (sections[current][match[1]] ??= []).push(match[2].trim());
  }
  return sections;
}

const lastOf = (section, key) => section?.[key]?.at(-1);

function commonFindings(unit, text) {
  const findings = [];
  if (text.includes('\r')) findings.push(`${unit}: Zeilenenden mit \\r`);
  // Auch in Kommentaren: Was hier steht, landet im Repo und in /etc/systemd/system.
  if (/https?:\/\//i.test(text))
    findings.push(`${unit}: Adresse in der Unit (gehört in disk-watch.env)`);
  return findings;
}

function serviceFindings(text) {
  const findings = commonFindings('service', text);
  const service = unitSections(text).Service;
  if (lastOf(service, 'User') !== 'flovu') findings.push('service: User muss flovu sein');
  if (lastOf(service, 'ExecStart') !== SCRIPT)
    findings.push(`service: ExecStart muss ${SCRIPT} sein`);
  if (!TRUE.has(lastOf(service, 'NoNewPrivileges') ?? '')) {
    findings.push('service: NoNewPrivileges fehlt');
  }
  if (!['strict', 'full'].includes(lastOf(service, 'ProtectSystem') ?? '')) {
    findings.push('service: ProtectSystem muss strict oder full sein');
  }
  return findings;
}

function timerFindings(text) {
  const findings = commonFindings('timer', text);
  const sections = unitSections(text);
  const calendar = sections.Timer?.OnCalendar ?? [];
  if (calendar.length === 0 || !calendar.every((value) => HOURLY.test(value))) {
    findings.push('timer: OnCalendar muss stündlich sein');
  }
  if (!TRUE.has(lastOf(sections.Timer, 'Persistent') ?? '')) {
    findings.push('timer: Persistent fehlt (verpasster Lauf nach dem Hochfahren)');
  }
  if (
    !(sections.Install?.WantedBy ?? []).some((value) =>
      value.split(/\s+/).includes('timers.target'),
    )
  ) {
    findings.push('timer: WantedBy muss timers.target sein');
  }
  return findings;
}

/** flovu-disk-watch.service und flovu-disk-watch.timer als { service, timer }. */
export function diskWatchUnitFindings({ service, timer }) {
  return [...serviceFindings(service), ...timerFindings(timer)];
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Kopie ohne \r: eine unter Windows ausgecheckte Datei liefe sonst nicht.
const stripped = (source, target) =>
  new RegExp(`^tr\\s+-d\\s+'\\\\r'\\s*<\\s*${escape(source)}\\s*>\\s*${escape(target)}$`);

const SETUP_STEPS = [
  [stripped('disk-watch.sh', SCRIPT), `Skript nicht ohne \\r nach ${SCRIPT} kopiert`],
  [new RegExp(`^chown\\s+root(?::root)?\\s+${escape(SCRIPT)}$`), 'Skript gehört nicht root'],
  [new RegExp(`^chmod\\s+755\\s+${escape(SCRIPT)}$`), 'Skript nicht auf 755 gesetzt'],
  [
    stripped('flovu-disk-watch.service', `${UNIT_DIR}/flovu-disk-watch.service`),
    `flovu-disk-watch.service nicht ohne \\r nach ${UNIT_DIR} kopiert`,
  ],
  [
    stripped('flovu-disk-watch.timer', `${UNIT_DIR}/flovu-disk-watch.timer`),
    `flovu-disk-watch.timer nicht ohne \\r nach ${UNIT_DIR} kopiert`,
  ],
  [/^systemctl\s+daemon-reload$/, 'systemctl daemon-reload fehlt'],
  [
    /^systemctl\s+enable\s+--now\s+flovu-disk-watch\.timer$/,
    'systemctl enable --now flovu-disk-watch.timer fehlt',
  ],
];

/** setup-host.sh: richtet die Plattenwarnung ein, bevor es HOST-FERTIG meldet. */
export function diskWatchSetupFindings(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const done = lines.findIndex((line) => line.includes('HOST-FERTIG'));
  const steps = (done === -1 ? lines : lines.slice(0, done)).filter(
    (line) => !line.startsWith('#'),
  );
  return SETUP_STEPS.filter(([pattern]) => !steps.some((line) => pattern.test(line))).map(
    ([, message]) => `setup-host.sh, Plattenwarnung: ${message}`,
  );
}
