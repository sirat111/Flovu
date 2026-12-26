import { z } from 'zod';
import { type Cents, NonNegativeCentsSchema } from './money.js';

// Preisliste des Betreiber-Bereichs (ADR 0069): nur anfügbare Fassungen mit „gültig ab“. Alle Beträge sind netto.
//
// Diese Datei ist auch der schmale Eingang `@fluvo/schemas/operator-price-list` für die Betreiber-App und importiert
// deshalb nur Zod und das Geld-Schema.

// Feste Liste der Module; jede Fassung nennt alle. Ein neues Modul braucht eine neue Spalte, also eine Migration.
export const PRICE_LIST_MODULES = [
  'base',
  'kitchen',
  'kitchen_station',
  'driver',
  'website',
  'phone_ai',
  'whatsapp',
] as const;
export const PriceListModuleSchema = z.enum(PRICE_LIST_MODULES);
export type PriceListModule = z.infer<typeof PriceListModuleSchema>;

// Obergrenzen gegen Tippfehler und Überlauf, keine Geschäftsregel. Dieselben Zahlen stehen als CHECK an der Tabelle
// (Migration 0066).
export const PRICE_LIST_MAX_CENTS = 10_000_000;
export const PRICE_LIST_MAX_COMMISSION_BP = 10_000;

// Kalendertag als `YYYY-MM-DD`. PostgreSQL kennt kein Jahr 0, Zod schon.
export const PriceListDateSchema = z.iso.date().refine((date) => date >= '0001-01-01');

const PriceListCentsSchema = NonNegativeCentsSchema.max(PRICE_LIST_MAX_CENTS);

export const PriceListTermsSchema = z
  .object({
    valid_from: PriceListDateSchema,
    // Hundertstel Prozent (Basispunkte): 123 heißt 1,23 %.
    commission_rate_bp: z.number().int().nonnegative().max(PRICE_LIST_MAX_COMMISSION_BP),
    setup_fee_cents: PriceListCentsSchema,
    // Monatspreis je Modul. Mit der festen Liste als Schlüssel verlangt `record` jedes Modul und lehnt jedes andere ab.
    module_prices_cents: z.record(PriceListModuleSchema, PriceListCentsSchema),
  })
  .strict();
export type PriceListTerms = z.infer<typeof PriceListTermsSchema>;

// Eine Fassung, wie sie gespeichert ist.
export const StoredPriceListVersionSchema = PriceListTermsSchema.extend({
  id: z.uuid(),
  created_at: z.iso.datetime(),
}).strict();
export type StoredPriceListVersion = z.infer<typeof StoredPriceListVersionSchema>;

// Zustand am heutigen Tag in Deutschland. `superseded`: durch eine später angelegte Fassung mit demselben Datum
// berichtigt. `past`: durch eine Fassung mit späterem Datum abgelöst.
export const PRICE_LIST_STATUSES = ['superseded', 'past', 'current', 'upcoming'] as const;
export const PriceListStatusSchema = z.enum(PRICE_LIST_STATUSES);
export type PriceListStatus = z.infer<typeof PriceListStatusSchema>;

export const PriceListVersionSchema = StoredPriceListVersionSchema.extend({
  status: PriceListStatusSchema,
}).strict();
export type PriceListVersion = z.infer<typeof PriceListVersionSchema>;

// `GET /api/operator/price-list`: spätestes „gültig ab“ zuerst, bei gleichem Datum die zuletzt angelegte zuerst.
// `latest_version_id` ist die zuletzt angelegte, gleich ab wann sie gilt: der Stand, den ein Anfügen erwartet.
export const OperatorPriceListResponseSchema = z
  .object({
    today: PriceListDateSchema,
    latest_version_id: z.uuid().nullable(),
    versions: z.array(PriceListVersionSchema),
  })
  .strict();
export type OperatorPriceListResponse = z.infer<typeof OperatorPriceListResponseSchema>;

// `GET /api/operator/price-list/effective?on=YYYY-MM-DD`. Ohne Zustand: Der gälte für heute und widerspräche an einem
// anderen Tag der Frage. `null`, wenn an dem Tag noch keine Fassung gilt.
export const OperatorPriceListOnDateResponseSchema = z
  .object({ on: PriceListDateSchema, version: StoredPriceListVersionSchema.nullable() })
  .strict();
export type OperatorPriceListOnDateResponse = z.infer<typeof OperatorPriceListOnDateResponseSchema>;

// `POST /api/operator/price-list`. `expected_version_id` ist die zuletzt gesehene Fassung, `null` vor der ersten: Ein
// zweites Fenster nähme die Änderung des ersten sonst ohne Meldung zurück. Dass „gültig ab“ nicht vor heute liegt, prüft
// der Server mit seiner Uhr.
export const CreatePriceListVersionBodySchema = z
  .object({ expected_version_id: z.uuid().nullable(), terms: PriceListTermsSchema })
  .strict();
export type CreatePriceListVersionBody = z.infer<typeof CreatePriceListVersionBodySchema>;

export const CreatePriceListVersionResponseSchema = z
  .object({ version: PriceListVersionSchema })
  .strict();
export type CreatePriceListVersionResponse = z.infer<typeof CreatePriceListVersionResponseSchema>;

// Gründe einer Ablehnung: 400 für die ersten beiden, 409 für einen veralteten Stand.
export const CreatePriceListVersionErrorSchema = z
  .object({ error: z.enum(['bad_request', 'valid_from_in_past', 'version_conflict']) })
  .strict();
export type CreatePriceListVersionError = z.infer<typeof CreatePriceListVersionErrorSchema>;

// Getippter Text → Ganzzahl in Hundertsteln. Nur das deutsche Komma trennt Nachkommastellen; Tausenderpunkte gelten
// nur mit Komma dahinter, denn „1.234“ und „49.90“ sind mehrdeutig. Gerechnet wird auf den Ziffern, nie mit
// Gleitkomma. Die Stellenzahl ist begrenzt, damit jede Zahl sicher im Ganzzahlbereich bleibt.
const EURO_TEXT = /^(0|[1-9]\d{0,8}|[1-9]\d{0,2}(?:\.\d{3}){1,2}(?=,))(?:,(\d{1,2}))?$/;
const PERCENT_TEXT = /^(0|[1-9]\d{0,2})(?:,(\d{1,2}))?$/;

function hundredthsOf(text: string, pattern: RegExp, max: number): number | null {
  const match = pattern.exec(text.trim());
  const whole = match?.[1];
  if (whole === undefined) return null;
  const fraction = (match?.[2] ?? '').padEnd(2, '0');
  const value = Number(whole.replaceAll('.', '')) * 100 + Number(fraction);
  return value > max ? null : value;
}

// `null`, wenn der Text kein Betrag bis zur Obergrenze ist; jedes andere Ergebnis nimmt `PriceListTermsSchema` an.
export function parseEuroToCents(text: string): Cents | null {
  return hundredthsOf(text, EURO_TEXT, PRICE_LIST_MAX_CENTS);
}

// „7,25“ → 725. `null`, wenn der Text kein Prozentsatz von 0 bis 100 ist.
export function parsePercentToBasisPoints(text: string): number | null {
  return hundredthsOf(text, PERCENT_TEXT, PRICE_LIST_MAX_COMMISSION_BP);
}
