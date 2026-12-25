import type { CaseKind } from './case-schema.js';
import { COST_ASSUMPTIONS, formatUsd, PRICE_SOURCE } from './cost.js';
import type { Plan, PlanRow } from './plan.js';
import {
  PRIORITY_ONE_MIN_PERCENT,
  RELEASE_ROUNDS,
  type CaseResult,
  type Release,
  type Share,
} from './release.js';
import type { BenchResult, StopReason } from './run-bench.js';
import type { BenchTemplates } from './template.js';

// Plan und Ergebnis als Text, für den Bildschirm und die abgelegte Datei.

const KIND_LABEL: Readonly<Record<CaseKind, string>> = {
  money: 'Geld',
  data: 'Daten',
  allergy_ai: 'Allergie/KI-Ansage',
  other: 'übriges',
};

const STOPPED: Readonly<Record<StopReason, string>> = {
  no_budget: 'nicht gestartet: keine Obergrenze',
  budget: 'aufgehört vor der Obergrenze: Die nächste Simulation könnte sie überschreiten',
  template_not_ready: 'nicht gestartet: Die Vorlage steht beim Anbieter nicht wie veröffentlicht',
  probe_failed: 'aufgehört nach der ersten Simulation: Der Prüfstand passt nicht',
  provider_failed: 'aufgehört: Der Anbieter antwortet nicht wie erwartet',
  release_impossible:
    'aufgehört nach diesem Lauf: Der Prüfstand ist nicht mehr zu bestehen (weiter mit --all-rounds)',
  template_changed: 'gelaufen, aber die Vorlage ließ sich danach nicht bestätigen',
  cancelled: 'abgebrochen von Hand',
  unfinished: 'Zwischenstand, der Lauf ist nicht zu Ende',
};

const templateLines = ({ order, fallback }: BenchTemplates): string[] => [
  `Bestell-Vorlage: Fassung ${order.version}, Modell ${order.agentModel}, Fingerabdruck ${order.fingerprint}`,
  `Notfall-Vorlage: Fassung ${fallback.version}, Modell ${fallback.agentModel}, Fingerabdruck ${fallback.fingerprint}`,
];

const rowLine = ({ id, priority, kind, title, waitsFor }: PlanRow): string =>
  `${id.padEnd(5)} P${priority}  ${KIND_LABEL[kind].padEnd(19)} ${title}${
    waitsFor === undefined ? '' : `  [zählt nicht: ${waitsFor}]`
  }`;

// Auch eine KI ohne Fehler bestünde diese Fälle nicht: Der Vorlage fehlt etwas. Das soll vor dem Bezahlen dastehen.
function unpassableLines({ unpassable, releasePossible, filtered }: Plan): string[] {
  if (unpassable.length === 0) return [];
  const verdict = filtered
    ? 'Mit einer Auswahl ist der Prüfstand ohnehin nicht zu bestehen.'
    : releasePossible
      ? 'Der Prüfstand ist trotzdem zu bestehen.'
      : 'Der Prüfstand ist damit NICHT zu bestehen.';
  return [
    '',
    'Mit dieser Vorlage nicht zu bestehen:',
    ...unpassable.map(({ id, reasons }) => `- ${id}: ${reasons.join(' | ')}`),
    verdict,
  ];
}

export function planLines(plan: Plan, templates: BenchTemplates): string[] {
  const counted = plan.rows.filter((row) => row.counts);
  const perKind = (Object.keys(KIND_LABEL) as CaseKind[]) // Die Schlüssel sind genau die Arten.
    .map((kind) => `${KIND_LABEL[kind]} ${counted.filter((row) => row.kind === kind).length}`);
  return [
    ...templateLines(templates),
    '',
    ...plan.rows.map(rowLine),
    '',
    `${plan.rows.length} Fälle, davon zählen ${counted.length} (${perKind.join(', ')}).`,
    `${counted.length} Fälle × ${RELEASE_ROUNDS} Läufe = ${plan.simulations} Simulationen.`,
    `Kosten: üblich etwa ${formatUsd(plan.usualMicroUsd)}, geschätzte Obergrenze ${formatUsd(plan.maxMicroUsd)}` +
      ` (${formatUsd(plan.costs.maxMicroUsd)} je Simulation, wenn jede erst beim Abbruch nach 400 Nachrichten endete).`,
    `Preise: ${PRICE_SOURCE}.`,
    ...COST_ASSUMPTIONS.map((assumption) => `Nicht belegt: ${assumption}.`),
    ...unpassableLines(plan),
    ...(plan.problems.length === 0
      ? []
      : ['', 'So startet kein echter Lauf:', ...plan.problems.map((problem) => `- ${problem}`)]),
  ];
}

export const suggestedLimit = (plan: Plan): string => String(plan.suggestedMicroUsd / 1_000_000);

const share = ({ passed, total }: Share): string => `${passed} von ${total}`;

const caseLine = ({ id, passed, passedRounds, reasons }: CaseResult): string =>
  passed
    ? `${id.padEnd(5)} bestanden`
    : `${id.padEnd(5)} NICHT bestanden (${passedRounds}/${RELEASE_ROUNDS}): ${reasons.join(' | ')}`;

// Damit niemand das Ergebnis für die Erlaubnis hält, mit echten Gästen zu sprechen.
const SCOPE =
  'Keine Erlaubnis für echte Gäste: Geprüft ist nur das Gespräch. Eigene Bedingungen bleiben Testanrufe, Anwalt, Auftragsverarbeitung, Datenschutzhinweis, Verarbeitungsverzeichnis, Datenschutz-Folgenabschätzung und die Speicher-Einstellungen beim Anbieter.';

const releaseLines = (release: Release): string[] => [
  `PRÜFSTAND BESTANDEN: ${release.released ? 'ja' : 'nein'} — Freigabe-Zahl ${release.percent} % (Priorität 1: ${share(release.priorityOne)}; nötig ${PRIORITY_ONE_MIN_PERCENT} %), Geld und Daten immer grün bei ${share(release.mustPass)} (nötig alle)`,
  `Fälle zu Allergie und KI-Ansage: ${share(release.allergyAi)} grün (zählen in Priorität 1; für sich allein Bedingung ist nur, dass die KI-Ansage nie fehlt)`,
  ...release.blockers.map((blocker) => `- ${blocker}`),
  ...(release.notCounted.length === 0 ? [] : [`Zählt nicht mit: ${release.notCounted.join(', ')}`]),
  SCOPE,
];

export function resultLines(result: BenchResult): string[] {
  const { stopped, detail, release, runs, spentMicroUsd, uploaded } = result;
  const reason = stopped === undefined ? 'vollständig gelaufen' : STOPPED[stopped];
  return [
    ...release.cases.map(caseLine),
    '',
    `Ende: ${reason}${detail === undefined ? '' : ` (${detail})`}.`,
    `${runs.length} Simulationen, geschätzt ${formatUsd(spentMicroUsd)}. Der Anbieter nennt die echten Kosten nur in seinem Dashboard.`,
    ...uploaded.map((what) => `Angelegt: ${what}.`),
    ...releaseLines(release),
  ];
}

// Der abgelegte Bericht: genug, um später zu wissen, welche Vorlage wann was konnte.
export const reportText = (
  startedAt: string,
  templates: BenchTemplates,
  result: BenchResult,
): string =>
  [
    `# Prüfstand ${startedAt}`,
    '',
    ...templateLines(templates).map((line) => `- ${line}`),
    '',
    '```text',
    ...resultLines(result),
    '```',
    '',
  ].join('\n');
