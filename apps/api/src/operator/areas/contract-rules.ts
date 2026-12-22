import type { ContractVersion, StoredContractVersion } from '@fluvo/schemas';
import { mapVersionStates } from './version-states.js';

// Reine Regeln des Vertrags je Kunde (ADR 0069, Nachtrag 2026-12-22). Tage sind `YYYY-MM-DD`; als Text verglichen
// ergeben sie die Reihenfolge der Tage.

// Listen-Reihenfolge: spätestes „gültig ab“ zuerst, bei gleichem Datum die höchste Nummer. Die Nummer statt der
// Anlagezeit, weil zwei Fassungen denselben Zeitpunkt tragen können.
function latestFirst(a: StoredContractVersion, b: StoredContractVersion): number {
  if (a.terms.valid_from === b.terms.valid_from) return b.version_no - a.version_no;
  return a.terms.valid_from < b.terms.valid_from ? 1 : -1;
}

// Zustand jeder Fassung am Tag `today`, nach denselben Regeln wie die Preisliste. Sortiert selbst, damit das Ergebnis
// nicht von der Reihenfolge der Abfrage abhängt.
export function withContractStates(
  versions: readonly StoredContractVersion[],
  today: string,
): ContractVersion[] {
  return mapVersionStates(
    [...versions].sort(latestFirst),
    (version) => version.terms.valid_from,
    today,
    (version, state) => ({ ...version, state }),
  );
}

// Vertragsbeginn am Tag `today`, nur berechnet, nie gespeichert. Auf der Zeitachse der nicht ersetzten Fassungen
// beendet eine Kündigung einen Vertrag; „pausiert“ und „Einrichtung“ beenden ihn nicht, mehrere Kündigungen
// hintereinander zählen wie eine. Maßgeblich ist der Vertrag mit der letzten nicht gekündigten Fassung bis heute: der
// laufende oder, ist heute gekündigt, der zuletzt beendete. Gilt bis heute keine solche Fassung, der erste. Der Beginn
// ist sein erster aktiver Tag, auch künftig; ohne einen solchen `null`. Kommt ein gekündigter Kunde zurück, zählt so
// der neue Vertrag, sobald er gilt.
export function contractStartOf(
  versions: readonly StoredContractVersion[],
  today: string,
): string | null {
  const timeline = withContractStates(versions, today)
    .filter((version) => version.state !== 'superseded')
    .reverse();

  const contracts: StoredContractVersion[][] = [];
  let open: StoredContractVersion[] = [];
  for (const version of timeline) {
    if (version.terms.status !== 'cancelled') {
      open.push(version);
    } else if (open.length > 0) {
      contracts.push(open);
      open = [];
    }
  }
  if (open.length > 0) contracts.push(open);

  const startedByToday = contracts.filter((contract) =>
    contract.some((version) => version.terms.valid_from <= today),
  );
  const relevant = startedByToday[startedByToday.length - 1] ?? contracts[0];
  const firstActive = relevant?.find((version) => version.terms.status === 'active');
  return firstActive?.terms.valid_from ?? null;
}
