// Lädt das Vergleichs-Image, bevor etwas damit läuft. Ohne diesen Schritt lädt `docker run` es nebenbei nach, und eine
// kurze Netz-Störung sieht aus wie eine gescheiterte Prüfung. Wiederholt wird nur dieses Laden, nie eine Suche oder ein
// Vergleich: Ein Fund bleibt beim ersten Mal ein Fund. Docker, Pause und Ausgabe werden hereingereicht.
import { DockerTimeout } from './docker.mjs';

/** @import { DockerResult } from './docker.mjs' */
/** Pausen zwischen den Versuchen; einen Versuch mehr als Pausen gibt es. */
export const PULL_PAUSES_MS = [5_000, 20_000];
const ATTEMPTS = PULL_PAUSES_MS.length + 1;
// Je Versuch. Fertig geladene Schichten behält Docker, der nächste Versuch setzt darauf auf.
const PULL_TIMEOUT_MS = 300_000;
const MAX_REASON = 300;

const NO_FINDING = 'Das ist kein Befund am geprüften Image; die Prüfung ist nicht abgeschlossen.';
const REGISTRY = `Ursache: Netz oder Registry. ${NO_FINDING} Den Lauf später wiederholen.`;
// Antworten, die beim nächsten Versuch dieselben wären.
const LASTING = [
  {
    // Je nach Speicher von Docker heißt dieselbe Antwort anders. `failed to resolve reference` allein genügt nicht: So
    // beginnt auch die Meldung, wenn die Registry nicht erreichbar war.
    pattern:
      /manifest unknown|manifest for \S+ not found|repository does not exist|no matching manifest|failed to resolve reference "([^"]+)": \1: not found/i,
    cause: `Ursache: Die Registry kennt diese Angabe nicht. ${NO_FINDING} Tag und Digest im Dockerfile prüfen.`,
  },
  {
    pattern:
      /no space left on device|cannot connect to the docker daemon|failed to connect to the docker api|error during connect/i,
    cause: `Ursache: Docker auf diesem Rechner (Speicherplatz oder Dienst). ${NO_FINDING} Docker starten oder Platz schaffen, dann den Lauf wiederholen.`,
  },
];

/**
 * Die letzte Zeile, die Docker schrieb. Adressen darin verlieren Anmeldeteil und Abfrageteil: Beide können einen Zugang tragen.
 * @param {Pick<DockerResult, 'code' | 'stderr'>} result
 */
function lastLine({ code, stderr }) {
  const line = stderr
    .split(/\r?\n/)
    .map((text) => text.trim())
    .filter((text) => text !== '' && !/^(Run|See) 'docker /.test(text))
    .at(-1);
  if (line === undefined) return `ohne Meldung, Exit-Code ${code}`;
  return line.replace(/\/\/[^\s/?"]+@/g, '//').replace(/(https?:\/\/[^\s?"]+)\?[^\s"]*/g, '$1');
}

/** @param {string} reason */
const shorten = (reason) =>
  reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON)}…` : reason;

/**
 * Der Grund von Docker für die Ausgabe, ohne Zugangsdaten und in begrenzter Länge.
 * @param {Pick<DockerResult, 'code' | 'stderr'>} result
 */
export const failureReason = (result) => shorten(lastLine(result));

/**
 * @typedef {(args: string[], options?: { timeoutMs?: number }) => Promise<DockerResult>} Docker
 * @param {string} reference
 * @param {Docker} docker
 */
async function pullOnce(reference, docker) {
  try {
    const pulled = await docker(['pull', '--quiet', reference], { timeoutMs: PULL_TIMEOUT_MS });
    return pulled.code === 0 ? null : lastLine(pulled);
  } catch (error) {
    if (error instanceof DockerTimeout) return `Frist überschritten (${error.message})`;
    throw error;
  }
}

/**
 * Sorgt dafür, dass `reference` lokal liegt. `{ ok: true }` oder `{ ok: false, reason }` mit dem Grund von Docker und
 * der Ursache. `beforeAttempt` läuft vor jedem Versuch und darf werfen (Abbruch von außen).
 * @param {string} reference
 * @param {{ docker: Docker, sleep: (ms: number) => Promise<unknown>, note: (text: string) => void, beforeAttempt: () => void }} tools
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
export async function ensurePulled(reference, { docker, sleep, note, beforeAttempt }) {
  const present = await docker(['image', 'inspect', '--format', '{{.Id}}', reference]);
  if (present.code === 0) return { ok: true };
  for (let attempt = 1; ; attempt += 1) {
    beforeAttempt();
    const answer = await pullOnce(reference, docker);
    if (answer === null) return { ok: true };
    // Ungekürzt: Bei langen Namen steht das entscheidende Wort am Ende.
    const lasting = LASTING.find(({ pattern }) => pattern.test(answer));
    const reason = shorten(answer);
    if (lasting !== undefined || attempt === ATTEMPTS) {
      const cause = lasting?.cause ?? REGISTRY;
      return {
        ok: false,
        reason: `Vergleichs-Image ${reference} nicht geladen (Versuch ${attempt} von ${ATTEMPTS}): ${reason}\n${cause}`,
      };
    }
    const pause = PULL_PAUSES_MS[attempt - 1];
    note(
      `Vergleichs-Image: Laden gescheitert (Versuch ${attempt} von ${ATTEMPTS}): ${reason} — neuer Versuch in ${pause / 1000} s.`,
    );
    await sleep(pause);
  }
}
