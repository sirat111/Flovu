// Wächter vor `pnpm db:reset` (`docker compose down -v` löscht das ganze Datenbank-Volume).
//
// Freigabeliste statt Sperrliste: zurückgesetzt wird nur das Standard-Projekt (COMPOSE_PROJECT_NAME
// leer oder `fluvo`) mit der Entwicklungs-DB `fluvo` oder einer `*_test`-DB — und nie, wenn ein Name
// `pilot` enthält. Dieselbe Namensregel wie `assertLocalTestDatabase`
// (packages/db/test/helpers/assert-local-db.ts), hier als Node-Skript, weil sie vor Docker läuft.
//
// Zweite Prüfung im laufenden Container: Welche Datenbanken liegen tatsächlich im Volume? Liegt dort
// eine mit `pilot` (etwa weil eine Pilot-Kopie ohne eigenes COMPOSE_PROJECT_NAME dasselbe Volume
// nutzt), wird abgebrochen. Läuft kein Container, lässt sich der Inhalt nicht prüfen — dann wird
// ebenfalls abgebrochen, statt sich auf die Namen allein zu verlassen. Den Container dafür selbst zu
// starten, wäre eine Nebenwirkung, die beim Zurücksetzen niemand erwartet.
//
// `checkStartTarget` (vor `db:up` und `db:migrate`) setzt früher an: Eine Pilot-DB ohne eigenes
// Docker-Projekt landete im Volume der Entwicklung und wäre damit dem Zurücksetzen ausgeliefert.
// Die Namen sind Infrastruktur-Konfiguration, kein Personenbezug — sie dürfen in der Meldung stehen.
import { LIST_DATABASES_SQL, psqlCommand } from '../pilot-db/pilot-db.mjs';

const PILOT = 'pilot';
const DEFAULT_PROJECTS = ['', 'fluvo'];
const DEV_DATABASES = ['fluvo'];
const TEST_SUFFIX = '_test';

export function checkResetTarget(env) {
  const project = env.COMPOSE_PROJECT_NAME ?? '';
  const database = env.PGDATABASE ?? '';
  if (`${project} ${database}`.toLowerCase().includes(PILOT)) {
    return {
      ok: false,
      reason: `Abbruch: "${PILOT}" in COMPOSE_PROJECT_NAME="${project}" oder PGDATABASE="${database}" — eine Pilot-Datenbank wird nie zurückgesetzt.`,
    };
  }
  if (!DEFAULT_PROJECTS.includes(project)) {
    return {
      ok: false,
      reason: `Abbruch: COMPOSE_PROJECT_NAME="${project}" ist nicht das Entwicklungs-Projekt "fluvo".`,
    };
  }
  if (!DEV_DATABASES.includes(database) && !database.endsWith(TEST_SUFFIX)) {
    return {
      ok: false,
      reason: `Abbruch: PGDATABASE="${database}" ist weder "fluvo" noch eine Test-DB (*${TEST_SUFFIX}).`,
    };
  }
  return { ok: true };
}

// Beide Namen mit `pilot` oder keiner. Nur eins von beiden heißt: Entweder läge die Pilot-DB im Speicher
// der Entwicklung, oder im Pilot-Speicher läge eine DB mit Entwicklungsnamen (etwa `fluvo` nach einer
// kopierten .env), die seed, demo und die DB-Tests zurücksetzen dürften.
export function checkStartTarget(env) {
  const project = env.COMPOSE_PROJECT_NAME ?? '';
  const database = env.PGDATABASE ?? '';
  const pilotDatabase = database.toLowerCase().includes(PILOT);
  const pilotProject = project.toLowerCase().includes(PILOT);
  if (pilotDatabase && !pilotProject) {
    return {
      ok: false,
      reason: `Abbruch: PGDATABASE="${database}" ist eine Pilot-Datenbank, aber COMPOSE_PROJECT_NAME="${project}" kein Pilot-Projekt — sie landete im Speicher der Entwicklung. COMPOSE_PROJECT_NAME=fluvo-pilot setzen.`,
    };
  }
  if (pilotProject && !pilotDatabase) {
    return {
      ok: false,
      reason: `Abbruch: COMPOSE_PROJECT_NAME="${project}" ist das Pilot-Projekt, aber PGDATABASE="${database}" kein Pilot-Name — Seed, Vorführung und Tests dürften sie löschen. PGDATABASE=fluvo_pilot setzen.`,
    };
  }
  return { ok: true };
}

const psCommand = {
  command: 'docker',
  args: ['compose', 'ps', '--status', 'running', '--quiet', 'db'],
};

export async function runGuard({ env, run }) {
  const byName = checkResetTarget(env);
  if (!byName.ok) return { ok: false, message: byName.reason };

  try {
    const ps = await run(psCommand);
    if (ps.code !== 0) {
      return {
        ok: false,
        message:
          'Abbruch: Docker ließ sich nicht fragen, ob die Datenbank läuft — nichts gelöscht.',
      };
    }
    if (ps.stdout.trim() === '') {
      return {
        ok: false,
        message:
          'Abbruch: Der Datenbank-Container läuft nicht, darum lässt sich nicht prüfen, was im Volume liegt — nichts gelöscht. Erst `pnpm db:up`, dann noch einmal `pnpm db:reset`.',
      };
    }
    const listed = await run(psqlCommand({ user: 'postgres', database: 'postgres' }), {
      input: LIST_DATABASES_SQL,
    });
    if (listed.code !== 0) {
      return {
        ok: false,
        message:
          'Abbruch: Die Datenbanken im Volume ließen sich nicht auflisten — nichts gelöscht.',
      };
    }
    const pilots = listed.stdout
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter((name) => name.toLowerCase().includes(PILOT));
    if (pilots.length > 0) {
      return {
        ok: false,
        message: `Abbruch: Im Volume liegt eine Pilot-Datenbank (${pilots.join(', ')}) — es wird nie zurückgesetzt.`,
      };
    }
    return { ok: true, message: 'Volume geprüft: keine Pilot-Datenbank.' };
  } catch (error) {
    return {
      ok: false,
      message: `Abbruch: Docker nicht erreichbar (${error?.code ?? error?.name ?? 'unbekannt'}) — nichts gelöscht.`,
    };
  }
}
