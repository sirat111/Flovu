import {
  CreatePriceListVersionBodySchema,
  parseEuroToCents,
  parsePercentToBasisPoints,
  PRICE_LIST_MAX_CENTS,
  PRICE_LIST_MAX_COMMISSION_BP,
  PRICE_LIST_MODULES,
  PriceListDateSchema,
  type CreatePriceListVersionBody,
  type OperatorPriceListResponse,
  type PriceListModule,
  type PriceListVersion,
} from '@fluvo/schemas/operator-price-list';
import { formatCents, formatRate, inputText, MODULE_NAMES } from './words';

// Werte des Formulars als getippter Text, ihre Vorbelegung und der Weg zu ganzen Cent. Rein, ohne Oberfläche.

export type FieldId = 'valid_from' | PriceListModule | 'commission_rate' | 'setup_fee';
export type FormValues = Readonly<Record<FieldId, string>>;
export type FieldErrors = Readonly<Record<FieldId, string | null>>;

// Reihenfolge der Seite; das erste fehlerhafte Feld bekommt den Fokus.
export const FIELD_ORDER: readonly FieldId[] = [
  'valid_from',
  ...PRICE_LIST_MODULES,
  'commission_rate',
  'setup_fee',
];

export const FIELD_LABELS: Readonly<Record<FieldId, string>> = {
  valid_from: 'Gültig ab',
  ...MODULE_NAMES,
  commission_rate: 'Provision KI-Bestellungen, in Prozent',
  setup_fee: 'Einrichtung einmalig, in Euro',
};

// Der Umrechner unterscheidet falsche Schreibweise und zu hohen Wert nicht; der Satz nennt deshalb beides.
export const MONEY_INVALID = `Betrag wie 12,50 eingeben, höchstens ${formatCents(PRICE_LIST_MAX_CENTS)}.`;
export const RATE_INVALID = `Satz wie 1,23 eingeben, höchstens ${formatRate(PRICE_LIST_MAX_COMMISSION_BP)}.`;
export const DATE_INVALID = 'Datum fehlt oder ist ungültig.';
export const DATE_IN_PAST = 'Nur heute oder später.';

function perModule<T>(valueOf: (module: PriceListModule) => T): Record<PriceListModule, T> {
  return {
    base: valueOf('base'),
    kitchen: valueOf('kitchen'),
    kitchen_station: valueOf('kitchen_station'),
    driver: valueOf('driver'),
    website: valueOf('website'),
    phone_ai: valueOf('phone_ai'),
    whatsapp: valueOf('whatsapp'),
  };
}

export const NO_ERRORS: FieldErrors = {
  valid_from: null,
  ...perModule(() => null),
  commission_rate: null,
  setup_fee: null,
};

// Die zuletzt angelegte Fassung, nicht die mit dem spätesten „gültig ab“: Sonst käme die Vorlage aus einer Fassung,
// deren Datum vertippt wurde und weit in der Zukunft liegt. Dieselbe nennt das Anlegen als gesehenen Stand.
export function latestCreated(list: OperatorPriceListResponse): PriceListVersion | null {
  return list.versions.find((version) => version.id === list.latest_version_id) ?? null;
}

export function initialValues(list: OperatorPriceListResponse): FormValues {
  const { today } = list;
  const template = latestCreated(list);
  if (template === null) {
    return { valid_from: today, ...perModule(() => ''), commission_rate: '', setup_fee: '' };
  }
  return {
    valid_from: today,
    ...perModule((module) => inputText(template.module_prices_cents[module])),
    commission_rate: inputText(template.commission_rate_bp),
    setup_fee: inputText(template.setup_fee_cents),
  };
}

function dateError(value: string, today: string): string | null {
  if (!PriceListDateSchema.safeParse(value).success) return DATE_INVALID;
  return value < today ? DATE_IN_PAST : null;
}

export type ReadForm =
  | { readonly ok: true; readonly body: CreatePriceListVersionBody }
  | { readonly ok: false; readonly errors: FieldErrors };

// Tag und Stand sind die vom Laden der Seite; nach Mitternacht und nach einer fremden Änderung urteilt der Server.
export function readForm(values: FormValues, list: OperatorPriceListResponse): ReadForm {
  const prices = perModule((module) => parseEuroToCents(values[module]));
  const rate = parsePercentToBasisPoints(values.commission_rate);
  const setupFee = parseEuroToCents(values.setup_fee);
  const errors: FieldErrors = {
    valid_from: dateError(values.valid_from, list.today),
    ...perModule((module) => (prices[module] === null ? MONEY_INVALID : null)),
    commission_rate: rate === null ? RATE_INVALID : null,
    setup_fee: setupFee === null ? MONEY_INVALID : null,
  };
  if (FIELD_ORDER.some((id) => errors[id] !== null)) return { ok: false, errors };
  const body = CreatePriceListVersionBodySchema.parse({
    expected_version_id: list.latest_version_id,
    terms: {
      valid_from: values.valid_from,
      commission_rate_bp: rate,
      setup_fee_cents: setupFee,
      module_prices_cents: prices,
    },
  });
  return { ok: true, body };
}
