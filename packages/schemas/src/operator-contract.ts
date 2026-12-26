import { z } from 'zod';
import { NonNegativeCentsSchema } from './money.js';
import {
  PRICE_LIST_MAX_CENTS,
  PRICE_LIST_MAX_COMMISSION_BP,
  PRICE_LIST_STATUSES,
  PriceListStatusSchema,
} from './operator-price-list.js';

// Vertrag je Kunde im Betreiber-Bereich (ADR 0069, Nachtrag 2026-12-22): nur anfügbare Fassungen mit „gültig ab“ und
// Status. Je Modul heißt `null` nicht gebucht und ein Preis von 0 gebucht und kostenlos. Alle Beträge sind netto in
// ganzen Cent, der Satz in Hundertstel Prozent. Dieselben Grenzen und Regeln stehen als CHECK auf
// `operator_contract_versions`, verglichen in packages/db/test/operator-contract-versions-schema.db.test.ts.
//
// Diese Datei ist auch der schmale Eingang `@fluvo/schemas/operator-contract` für die Betreiber-App und importiert
// deshalb nur Zod, das Geld-Schema und die Preisliste.

// Jeder Wechsel des Status ist eine neue Fassung; „gekündigt“ gilt ab dem ersten Tag ohne Vertrag.
export const CONTRACT_STATUSES = ['setup', 'active', 'paused', 'cancelled'] as const;
export const ContractStatusSchema = z.enum(CONTRACT_STATUSES);
export type ContractStatus = z.infer<typeof ContractStatusSchema>;

// Grenzen gegen Tippfehler im Datum, keine Geschäftsregel: Eine Fassung lässt sich nie löschen. Die Vergangenheit ist
// erlaubt, damit sich ein laufender Vertrag nachtragen lässt.
export const CONTRACT_MIN_VALID_FROM = '2020-01-01';
export const CONTRACT_MAX_VALID_FROM = '2099-12-31';
export const ContractDateSchema = z.iso
  .date()
  .refine((date) => date >= CONTRACT_MIN_VALID_FROM && date <= CONTRACT_MAX_VALID_FROM);

export const CONTRACT_MAX_KITCHEN_STATIONS = 99;

const ContractCentsSchema = NonNegativeCentsSchema.max(PRICE_LIST_MAX_CENTS);
const BookedModuleSchema = z.object({ price_cents: ContractCentsSchema }).strict();
// Der Preis gilt je Station.
const KitchenStationsSchema = z
  .object({
    price_cents: ContractCentsSchema,
    count: z.number().int().min(1).max(CONTRACT_MAX_KITCHEN_STATIONS),
  })
  .strict();

// Je Modul der Preisliste ein Pflichtschlüssel: Ein weggelassenes Modul wäre zweideutig.
const ContractModulesSchema = z
  .object({
    base: BookedModuleSchema,
    kitchen: BookedModuleSchema.nullable(),
    kitchen_station: KitchenStationsSchema.nullable(),
    driver: BookedModuleSchema.nullable(),
    website: BookedModuleSchema.nullable(),
    phone_ai: BookedModuleSchema.nullable(),
    whatsapp: BookedModuleSchema.nullable(),
  })
  .strict();

export const ContractTermsSchema = z
  .object({
    valid_from: ContractDateSchema,
    status: ContractStatusSchema,
    commission_rate_bp: z.number().int().nonnegative().max(PRICE_LIST_MAX_COMMISSION_BP),
    setup_fee_cents: ContractCentsSchema,
    // Ein Mindestbetrag von 0 hieße dasselbe wie keiner.
    minimum_cents: z.number().int().min(1).max(PRICE_LIST_MAX_CENTS).nullable(),
    modules: ContractModulesSchema,
  })
  .strict()
  .refine((terms) => terms.modules.kitchen_station === null || terms.modules.kitchen !== null)
  .refine(
    (terms) =>
      terms.minimum_cents === null ||
      terms.modules.phone_ai !== null ||
      terms.modules.whatsapp !== null,
  );
export type ContractTerms = z.infer<typeof ContractTermsSchema>;

// Laufende Nummer je Kunde, in der Datenbank ein `integer`.
export const ContractVersionNoSchema = z.number().int().min(1).max(2_147_483_647);

export const StoredContractVersionSchema = z
  .object({
    version_no: ContractVersionNoSchema,
    created_at: z.iso.datetime(),
    terms: ContractTermsSchema,
  })
  .strict();
export type StoredContractVersion = z.infer<typeof StoredContractVersionSchema>;

// Dieselben Zustände wie bei der Preisliste; das Feld heißt `state`, damit es niemand mit dem Status des Vertrags
// verwechselt.
export const CONTRACT_VERSION_STATES = PRICE_LIST_STATUSES;
export const ContractVersionSchema = StoredContractVersionSchema.extend({
  state: PriceListStatusSchema,
}).strict();
export type ContractVersion = z.infer<typeof ContractVersionSchema>;

// `GET /api/operator/customers/:tenantId/contract`. `contract_start` ist der erste Tag, an dem eine Fassung mit Status
// „aktiv“ gilt, auch künftig; `latest_version_no` ist der Stand, den ein Anfügen erwartet. Spätestes „gültig ab“
// zuerst, bei gleichem Datum die höchste Nummer.
export const OperatorContractResponseSchema = z
  .object({
    tenant_id: z.uuid(),
    today: z.iso.date(),
    contract_start: z.iso.date().nullable(),
    latest_version_no: ContractVersionNoSchema.nullable(),
    versions: z.array(ContractVersionSchema),
  })
  .strict();
export type OperatorContractResponse = z.infer<typeof OperatorContractResponseSchema>;

// `POST`: `tenant_id` ist der geladene Kunde und muss zum Pfad passen, `expected_version_no` die zuletzt gesehene
// Nummer, `null` vor der ersten Fassung. `cancel_later` gibt es nur bei einer Kündigung: Fassungen, die danach beginnen,
// werden mit gekündigt. Ohne diese Angabe lehnt der Server die Kündigung ab, solange es solche gibt.
export const OperatorAppendContractBodySchema = z
  .object({
    tenant_id: z.uuid(),
    expected_version_no: ContractVersionNoSchema.nullable(),
    terms: ContractTermsSchema,
    cancel_later: z.literal(true).optional(),
  })
  .strict()
  .refine((body) => body.cancel_later === undefined || body.terms.status === 'cancelled');
export type OperatorAppendContractBody = z.infer<typeof OperatorAppendContractBodySchema>;

// Antwort auf das Anfügen: die neue Nummer, nie ein Inhalt. Wurden spätere Fassungen mit gekündigt, die letzte der neuen.
export const OperatorContractAppendedResponseSchema = z
  .object({ tenant_id: z.uuid(), version_no: ContractVersionNoSchema })
  .strict();
export type OperatorContractAppendedResponse = z.infer<
  typeof OperatorContractAppendedResponseSchema
>;

// Gründe, aus denen der Server eine neue Fassung ablehnt: ungültige Anfrage, ein anderer als der geladene Kunde, eine
// veraltete Nummer, eine Kündigung, nach der noch eine nicht gekündigte Fassung beginnt. Ein unbekannter Kunde ist 404
// wie jeder unbekannte Weg. Kein Grund nennt ein Feld oder einen Betrag.
export const OPERATOR_CONTRACT_ERRORS = [
  'bad_request',
  'customer_mismatch',
  'version_conflict',
  'later_versions',
] as const;
export const OperatorContractErrorSchema = z
  .object({ error: z.enum(OPERATOR_CONTRACT_ERRORS) })
  .strict();
export type OperatorContractError = z.infer<typeof OperatorContractErrorSchema>;
