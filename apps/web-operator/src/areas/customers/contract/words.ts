import type { ContractStatus, ContractVersion } from '@fluvo/schemas/operator-contract';
import type { OperatorCustomer } from '@fluvo/schemas/operator-customers';
import { formatDay, NET } from '../../price-list/words';

// Wortlaut des Vertrags je Kunde, aus dem bestätigten Entwurf `prototyp/betreiber-vertrag`. Status und Zustand stehen
// immer als Wort da, nie nur als Farbe.

export const FAILED = 'Der Vertrag ist gerade nicht verfügbar.';
export const NO_VERSION = 'Diese Fassung gibt es nicht.';

export const STATUS_WORDS: Readonly<Record<ContractStatus, string>> = {
  setup: 'in Einrichtung',
  active: 'aktiv',
  paused: 'pausiert',
  cancelled: 'gekündigt',
};

export const STATUS_HINTS: Readonly<Record<ContractStatus, string>> = {
  setup: 'Der Kunde wird vorbereitet, der Betrieb läuft noch nicht.',
  active: 'Der erste Tag mit „aktiv“ ist der Vertragsbeginn. Nach einer Kündigung zählt der neue.',
  paused: 'Der Vertrag ruht ab diesem Tag.',
  cancelled: 'Ab diesem Tag besteht kein Vertrag mehr.',
};

// Überschrift einer einzelnen Fassung nach ihrem Zustand am heutigen Tag.
export const STATE_TITLES: Readonly<Record<ContractVersion['state'], string>> = {
  current: 'Gültige',
  upcoming: 'Künftige',
  superseded: 'Ersetzte',
  past: 'Abgelöste',
};

// Wie der Kunde in einer Überschrift heißt: sein Name oder, ohne Namen, seine Kennung.
export function customerLabel(customer: OperatorCustomer): string {
  return customer.entry === 'complete' && customer.name !== null
    ? customer.name
    : `Kennung ${customer.tenant_id}`;
}

// Woher die Werte des Formulars stammen: eine Fassung des Vertrags, sonst die Preisliste.
export type Source =
  | { readonly kind: 'version'; readonly day: string; readonly from: string }
  | { readonly kind: 'first'; readonly day: string; readonly from: string }
  | { readonly kind: 'list'; readonly from: string }
  | { readonly kind: 'fallback'; readonly day: string; readonly from: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

export type TemplateSource = Extract<Source, { readonly kind: 'version' | 'first' }>;

function templateSentence(source: TemplateSource, filled: string): string {
  const from = formatDay(source.from);
  return source.kind === 'version'
    ? `${filled} mit der am ${formatDay(source.day)} geltenden Fassung, gültig ab ${from}.`
    : `Am ${formatDay(source.day)} gilt noch keine Fassung. ${filled} mit der ersten, gültig ab ${from}.`;
}

// Höfliche Ansage, wenn ein anderer Tag das Formular aus einer Fassung neu gefüllt hat.
export function versionSaid(source: TemplateSource): string {
  return templateSentence(source, 'Neu vorausgefüllt');
}

export const LIST_NOT_LOADED = 'Die Preisliste für diesen Tag ist gerade nicht verfügbar.';

function sourceSentence(source: Source): string | null {
  switch (source.kind) {
    case 'version':
    case 'first':
      return templateSentence(source, 'Vorausgefüllt');
    case 'list':
      return `Vorausgefüllt mit der Preisliste, gültig ab ${formatDay(source.from)}.`;
    case 'fallback':
      return `Für den ${formatDay(source.day)} gibt es keine Preisliste. Vorausgefüllt ist die heutige, gültig ab ${formatDay(source.from)}.`;
    case 'none':
      return 'Es gibt noch keine Preisliste. Alle Beträge von Hand eintragen.';
    case 'unknown':
      return null;
  }
}

// Hinweis unter der Überschrift des Formulars. `failedDay`: Die Preisliste dieses Tages ließ sich nicht laden.
export function sourceHint(source: Source, failedDay: string | null): string {
  return [
    sourceSentence(source),
    failedDay === null
      ? null
      : `Die Preisliste für den ${formatDay(failedDay)} ist gerade nicht verfügbar.`,
    NET,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

// Höfliche Ansage, wenn ein anderer Tag sichtbare Preise neu gefüllt hat; nennt die Quelle wie der Hinweis, nie einen
// Betrag.
export type RefillSource = Extract<Source, { readonly kind: 'list' | 'fallback' | 'none' }>;

export function refillSentence(source: RefillSource): string {
  switch (source.kind) {
    case 'list':
      return `Preise neu aus der Preisliste, gültig ab ${formatDay(source.from)}.`;
    case 'fallback':
      return `Für den ${formatDay(source.day)} gibt es keine Preisliste. Preise neu aus der heutigen, gültig ab ${formatDay(source.from)}.`;
    case 'none':
      return 'Es gibt keine Preisliste. Preise von Hand eintragen.';
  }
}
