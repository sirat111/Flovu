import {
  checkTransferPhone,
  CreateTenantInputSchema,
  MAX_CONTACT_PHONE_LENGTH,
  TENANT_SHEET,
  TENANT_SHEET_REQUIRED_COLUMNS,
  type TransferPhoneCheck,
} from '@fluvo/schemas';
import type { DataSheetSpec } from './sheets.js';

// Pflichtangaben einer Zeile: Keine darf leer sein, und in den Stammdaten muss jede auch stimmen, denn dort rutscht beim
// Ausfüllen leicht ein Hinweis in die Nachbarspalte. Die Regeln je Wert sind die Schemas, mit denen das Restaurant
// angelegt wird; ein zweites Regelwerk gibt es hier nicht.

export type RequiredValueReason =
  | 'value_missing'
  | 'price_missing'
  | 'name_invalid'
  | 'timezone_invalid'
  | 'cutoff_invalid'
  | 'transfer_phone_invalid'
  | 'transfer_phone_not_allowed'
  | 'transfer_phone_same';

export interface RequiredValueIssue {
  readonly column: string;
  readonly reason: RequiredValueReason;
}

// Wert einer Spalte dieser Zeile, ohne Leerzeichen am Rand; '' für eine leere Zelle.
type ValueOf = (column: string) => string;
type TenantColumn = (typeof TENANT_SHEET_REQUIRED_COLUMNS)[number];
type ValueRule = (value: string, valueOf: ValueOf) => RequiredValueReason | null;

const TRANSFER_PHONE_REASON: Readonly<
  Record<Extract<TransferPhoneCheck, { ok: false }>['error'], RequiredValueReason>
> = {
  invalid_input: 'transfer_phone_invalid',
  transfer_phone_not_allowed: 'transfer_phone_not_allowed',
  same_as_main_phone: 'transfer_phone_same',
};

const tenant = CreateTenantInputSchema.shape;

// Kommt eine Pflichtspalte dazu, fehlt hier ihr Eintrag, und die Typprüfung wird rot.
const TENANT_RULES: Readonly<Record<TenantColumn, ValueRule>> = {
  Name: (value) => (tenant.name.safeParse(value).success ? null : 'name_invalid'),
  Zeitzone: (value) => (tenant.timezone.safeParse(value).success ? null : 'timezone_invalid'),
  Tagesgrenze: (value) =>
    tenant.business_day_cutoff.safeParse(value).success ? null : 'cutoff_invalid',
  Durchstellnummer: (value, valueOf) => {
    // Die Regeln für Rufnummern rechnen bei sehr langem Text im Quadrat der Länge, und eine Zelle fasst 32.767 Zeichen.
    // Ein zu langes Telefon lehnt der Probelauf ab; zu vergleichen gibt es dann nichts.
    if (value.length > MAX_CONTACT_PHONE_LENGTH) return 'transfer_phone_invalid';
    const phone = valueOf('Telefon');
    const comparable = phone !== '' && phone.length <= MAX_CONTACT_PHONE_LENGTH;
    const checked = checkTransferPhone(value, comparable ? phone : null);
    return checked.ok ? null : TRANSFER_PHONE_REASON[checked.error];
  },
};

function ruleOf(spec: DataSheetSpec, column: string): ValueRule | undefined {
  if (spec.file !== TENANT_SHEET) return undefined;
  const known = TENANT_SHEET_REQUIRED_COLUMNS.find((c) => c === column);
  return known === undefined ? undefined : TENANT_RULES[known];
}

// `checkable`: ob eine Spalte in dieser Zeile zu prüfen ist, also in der Kopfzeile steht und noch nicht beanstandet ist.
export function requiredValueIssues(
  spec: DataSheetSpec,
  checkable: (column: string) => boolean,
  valueOf: ValueOf,
): readonly RequiredValueIssue[] {
  const issues = spec.neverBlank.filter(checkable).flatMap((column) => {
    const value = valueOf(column);
    const reason =
      value === '' ? 'value_missing' : (ruleOf(spec, column)?.(value, valueOf) ?? null);
    return reason === null ? [] : [{ column, reason }];
  });
  const [firstPrice, ...otherPrices] = spec.prices ?? [];
  if (firstPrice === undefined) return issues;
  const priceMissing = [firstPrice, ...otherPrices].every((c) => checkable(c) && valueOf(c) === '');
  return priceMissing ? [...issues, { column: firstPrice, reason: 'price_missing' }] : issues;
}
