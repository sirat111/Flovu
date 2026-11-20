import {
  CreateDeliveryZoneInputSchema,
  DELIVERY_ZONES_REQUIRED_COLUMNS,
  DELIVERY_ZONES_SHEET,
  DeliveryZonesColumnNameSchema,
  DeliveryZonesHintSchema,
  DeliveryZonesImportPlanSchema,
  DeliveryZonesIssueSchema,
  MAX_IMPORT_DELIVERY_ZONES,
  normalizeDistrict,
  parseImportCents,
  type Cents,
  type CreateTenantInput,
  type DeliveryZonesColumnName,
  type DeliveryZonesHint,
  type DeliveryZonesHintReason,
  type DeliveryZonesImportPlan,
  type DeliveryZonesIssue,
  type DeliveryZonesIssueReason,
  type PlannedDeliveryZone,
} from '@fluvo/schemas';
import {
  orderSetupFindings,
  readSetupSheet,
  SetupFindings,
  type SetupRow,
} from './delivery-setup-sheet.js';

// Lieferzonen eines neuen Restaurants aus `lieferzonen.csv` (Format in @fluvo/schemas, delivery-setup-import.ts), rein
// und ohne Datenbank: entweder ein Plan mit der Herkunft jeder Zone, oder alle Fehler der Datei auf einmal; Hinweise
// in beiden Fällen. Die Werte prüft das Eingabe-Schema des Zonen-Befehls (`createDeliveryZone`), mit dem Zonen auch
// von Hand angelegt werden; ob die Lieferzeit auf dem Raster des Restaurants liegt, prüft erst der Kern beim
// Schreiben. Die Datei ist freiwillig. Meldungen nennen nie einen Zelleninhalt.

export type DeliveryZonesImportPlanResult =
  | {
      readonly ok: true;
      // `null`: Die Datei liegt nicht im Ordner.
      readonly plan: DeliveryZonesImportPlan | null;
      readonly hints: readonly DeliveryZonesHint[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly DeliveryZonesIssue[];
      readonly hints: readonly DeliveryZonesHint[];
    };

const COLUMNS = DeliveryZonesColumnNameSchema.options;
const ZoneFields = CreateDeliveryZoneInputSchema.shape;

// Zeitzonen, in denen das Restaurant in Deutschland liegt und eine PLZ fünf Ziffern hat (Büsingen ist deutsches
// Gebiet mit eigener Zone).
const GERMAN_TIME_ZONES: ReadonlySet<string> = new Set(['Europe/Berlin', 'Europe/Busingen']);

// Leere Lieferzeit heißt „keine gepflegt“, wie beim Anlegen von Hand; einen Standardwert setzt der Import bewusst
// nicht, damit keine Zeit angesagt wird, die das Restaurant nie genannt hat.
const DELIVERY_TIME_WHEN_EMPTY = null;

// Minuten als Zahl, auch mit „min“ dahinter; Groß/klein und Leerzeichen egal.
const DELIVERY_TIME = /^(\d{1,5}) *(?:min)?$/i;

type ZoneFindings = SetupFindings<DeliveryZonesIssueReason>;

function amountOf(
  r: SetupRow<DeliveryZonesColumnName>,
  column: 'Mindestbestellwert' | 'Liefergebühr',
  findings: ZoneFindings,
): Cents | undefined {
  const amount = parseImportCents(r.cell(column));
  if (amount.kind === 'empty') {
    findings.error(r.row, column, 'amount_missing');
    return undefined;
  }
  const cents =
    amount.kind === 'cents' ? ZoneFields.min_order_cents.safeParse(amount.cents) : undefined;
  if (cents === undefined || !cents.success) {
    findings.error(r.row, column, 'amount_invalid');
    return undefined;
  }
  return cents.data;
}

// `undefined`: ungültig, gemeldet.
function deliveryTimeOf(
  r: SetupRow<DeliveryZonesColumnName>,
  findings: ZoneFindings,
): number | null | undefined {
  const text = r.cell('Lieferzeit').trim();
  if (text === '') return DELIVERY_TIME_WHEN_EMPTY;
  const digits = DELIVERY_TIME.exec(text)?.[1];
  const minutes =
    digits === undefined ? undefined : ZoneFields.delivery_time_minutes.safeParse(Number(digits));
  if (minutes === undefined || !minutes.success) {
    findings.error(r.row, 'Lieferzeit', 'delivery_time_invalid');
    return undefined;
  }
  return minutes.data;
}

interface ZoneContext {
  readonly findings: ZoneFindings;
  readonly hint: (
    row: number,
    column: DeliveryZonesColumnName,
    reason: DeliveryZonesHintReason,
  ) => void;
  readonly germany: boolean;
  // Vergleichsform der Ortsteile, die schon eine übernommene Zone trägt. Eine abgelehnte Zeile belegt ihren Namen
  // nicht: Gemeldet wird ein Doppel nur gegenüber einer Zone, die auch angelegt würde.
  readonly names: Set<string>;
}

// Die Zone einer Zeile; `undefined` bei einem Fehler, gemeldet.
function zoneOfRow(
  r: SetupRow<DeliveryZonesColumnName>,
  context: ZoneContext,
): PlannedDeliveryZone | undefined {
  const { findings, names } = context;
  // Erst die Ränder weg, dann das Schema des Befehls: Ein Leerzeichen am Rand ist kein Fehler.
  const name = ZoneFields.name.safeParse(r.cell('Ortsteil').trim());
  // Ohne Vergleichsform (nur bei leerem Namen, den das Schema schon ablehnt) ist der Name ungültig.
  const nameKey = name.success ? normalizeDistrict(name.data) : null;
  const duplicate = nameKey !== null && names.has(nameKey);
  if (nameKey === null) findings.error(r.row, 'Ortsteil', 'zone_name_invalid');
  else if (duplicate) findings.error(r.row, 'Ortsteil', 'zone_name_duplicate');

  const postal = ZoneFields.postal_code.safeParse(r.cell('PLZ').trim());
  if (!postal.success) findings.error(r.row, 'PLZ', 'postal_code_invalid');
  else if (context.germany && /^\d{4}$/.test(postal.data)) {
    context.hint(r.row, 'PLZ', 'postal_code_short');
  }

  const minOrder = amountOf(r, 'Mindestbestellwert', findings);
  const fee = amountOf(r, 'Liefergebühr', findings);
  const deliveryTime = deliveryTimeOf(r, findings);
  if (
    !name.success ||
    nameKey === null ||
    duplicate ||
    !postal.success ||
    minOrder === undefined ||
    fee === undefined ||
    deliveryTime === undefined
  ) {
    return undefined;
  }
  names.add(nameKey);
  return {
    name: name.data,
    postal_code: postal.data,
    min_order_cents: minOrder,
    delivery_fee_cents: fee,
    delivery_time_minutes: deliveryTime,
    source: { sheet: DELIVERY_ZONES_SHEET, row: r.row },
  };
}

export function planDeliveryZonesImport(
  bytes: Uint8Array | undefined,
  tenant: Pick<CreateTenantInput, 'timezone'>,
): DeliveryZonesImportPlanResult {
  if (bytes === undefined) return { ok: true, plan: null, hints: [] };
  const findings: ZoneFindings = new SetupFindings();
  const hints: DeliveryZonesHint[] = [];
  const hint = (
    row: number | null,
    column: DeliveryZonesColumnName | null,
    reason: DeliveryZonesHintReason,
  ) => hints.push({ sheet: DELIVERY_ZONES_SHEET, row, column, reason });

  const rows = readSetupSheet(
    bytes,
    { columns: COLUMNS, required: DELIVERY_ZONES_REQUIRED_COLUMNS },
    findings,
  );
  const zones: PlannedDeliveryZone[] = [];
  if (rows !== undefined) {
    if (rows.length === 0) hint(null, null, 'no_rows');
    if (rows.length > MAX_IMPORT_DELIVERY_ZONES) findings.error(null, null, 'too_many_zones');
    const context: ZoneContext = {
      findings,
      hint,
      germany: GERMAN_TIME_ZONES.has(tenant.timezone),
      names: new Set(),
    };
    // Eine viel zu lange Datei ist wohl die falsche; Zeilen hinter der Grenze werden nicht mehr geprüft, damit sie
    // keine Flut an Hinweisen erzeugen.
    for (const r of rows.slice(0, MAX_IMPORT_DELIVERY_ZONES)) {
      if (findings.isStopped) break;
      const zone = zoneOfRow(r, context);
      if (zone !== undefined) zones.push(zone);
    }
  }

  // Meldungen tragen nur Werte aus dem Format; die Prüfung am Schema hält das fest.
  const orderedHints = DeliveryZonesHintSchema.array().parse(orderSetupFindings(hints, COLUMNS));
  if (findings.errors.length > 0 || rows === undefined) {
    const errors = findings.errors.map((f) => ({ sheet: DELIVERY_ZONES_SHEET, ...f }));
    return {
      ok: false,
      errors: DeliveryZonesIssueSchema.array().parse(orderSetupFindings(errors, COLUMNS)),
      hints: orderedHints,
    };
  }
  // Der Plan baut auf den Feldern des Zonen-Befehls auf; scheitert er daran, ist oben eine Regel verletzt.
  return { ok: true, plan: DeliveryZonesImportPlanSchema.parse({ zones }), hints: orderedHints };
}
