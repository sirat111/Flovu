// Fehlstarts der Image-Prüfung (cli.mjs): mit welcher unvollständigen oder falschen Umgebung ein Image starten soll
// und welche Feldnamen es dabei nennen muss. Eigene Datei, weil es reine Daten sind: Hier läuft kein Container.

/** @import { Target } from './image-check.mjs' */

// Fehlstarts je Ziel: Umgebung, Feldnamen, die die Ausgabe nennen muss, und Befehl beim Start (ohne
// Angabe der des Images).
/**
 * @typedef {{ label: string, env: string[], expect: string[], command?: string[] }} FailedStart
 * @param {Target} target
 * @param {string} marker
 * @returns {FailedStart[]}
 */
export function failedStartCases(target, marker) {
  if (target === 'backup') return backupFailedStartCases(marker);
  return [
    { label: 'leere Umgebung', env: [], expect: ['PGHOST', 'FLOVU_APP_PASSWORD'] },
    {
      label: 'ungültige Server-Felder',
      env: [`FLOVU_PORT=${marker}`, `FLOVU_LOG_LEVEL=${marker}`],
      expect: ['FLOVU_PORT', 'FLOVU_LOG_LEVEL'],
    },
    {
      label: 'ungültige Datenbank-Felder',
      env: [`PGPORT=${marker}`, `FLOVU_APP_PASSWORD=${marker}`],
      expect: ['PGPORT', 'PGHOST'],
    },
    ...(target === 'app' ? operatorCommandFailedStartCases(marker) : []),
  ];
}

// Der Konto-Befehl des Betreiber-Bereichs liegt im Programm-Image (ADR 0071 Punkt 7). Lädt er dort, prüft er seine
// Umgebung vor jedem Zugriff und nennt nur Feldnamen; so belegt der Fehlstart, dass er samt allem, was er lädt, im
// Image liegt.
const OPERATOR_COMMAND = [
  'node',
  '--import',
  './apps/api/demo/enable-ts.mjs',
  'apps/api/ops/operator-account.ts',
  'status',
  '--login',
  'pruef-konto',
];

/**
 * @param {string} marker
 * @returns {FailedStart[]}
 */
function operatorCommandFailedStartCases(marker) {
  return [
    {
      label: 'Konto-Befehl, leere Umgebung',
      env: [],
      command: OPERATOR_COMMAND,
      expect: ['PGHOST', 'FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD'],
    },
    {
      label: 'Konto-Befehl, ungültiger Schlüssel des zweiten Faktors',
      env: [
        'PGHOST=db',
        'PGPORT=5432',
        'PGDATABASE=fluvo',
        'FLOVU_OPERATOR_USER=fluvo_operator',
        `FLOVU_OPERATOR_PASSWORD=${marker}`,
        `FLOVU_OPERATOR_TOTP_KEY=${marker}`,
      ],
      command: OPERATOR_COMMAND,
      expect: ['FLOVU_OPERATOR_TOTP_KEY'],
    },
  ];
}

// Das Sicherungsprogramm prüft seine Umgebung beim Start (apps/backup/src/config.ts) und nennt je
// Problem nur Namen und Regel. Auch ein gültiger Wert (Passwort, Zugangsschlüssel) erscheint nie.
/**
 * @param {string} marker
 * @returns {FailedStart[]}
 */
function backupFailedStartCases(marker) {
  return [
    {
      label: 'leere Umgebung, Zeitplan',
      env: [],
      expect: [
        'FLOVU_BACKUP_DB_HOST',
        'FLOVU_BACKUP_DB_PASSWORD',
        'FLOVU_BACKUP_AGE_RECIPIENT',
        'FLOVU_BACKUP_STORAGE',
      ],
    },
    {
      label: 'leere Umgebung, Sicherung vor einem Deploy',
      env: [],
      command: ['once'],
      expect: ['FLOVU_BACKUP_DB_HOST', 'FLOVU_BACKUP_PROBE_PASSWORD'],
    },
    {
      label: 'ungültige Felder',
      env: [
        `FLOVU_BACKUP_DB_PORT=${marker}`,
        `FLOVU_BACKUP_AGE_RECIPIENT=${marker}`,
        `FLOVU_BACKUP_HEARTBEAT_URL=${marker}`,
      ],
      expect: ['FLOVU_BACKUP_DB_PORT', 'FLOVU_BACKUP_AGE_RECIPIENT', 'FLOVU_BACKUP_HEARTBEAT_URL'],
    },
    {
      label: 'gültige Geheimnisse, übrige Felder fehlen',
      env: [
        `FLOVU_BACKUP_DB_PASSWORD=${marker}`,
        `FLOVU_BACKUP_PROBE_PASSWORD=${marker}`,
        `FLOVU_BACKUP_S3_SECRET_ACCESS_KEY=${marker}`,
      ],
      expect: ['FLOVU_BACKUP_DB_HOST', 'FLOVU_BACKUP_PROBE_HOST'],
    },
  ];
}
