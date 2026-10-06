// Geschaeftstag einer Sofortbestellung (AP-019, Plan B3, K5 `orders.business_date`, FA-16): der
// UTC-Zeitpunkt wird in die Restaurant-Zeitzone uebersetzt; liegt die Ortszeit VOR der Tagesgrenze
// (`tenants.business_day_cutoff`, Standard 04:00), zaehlt die Bestellung zum Vortag. Reine Funktion:
// Uhr wird hereingereicht, keine neue Abhaengigkeit — die Zeitzonen-Arithmetik macht
// `Intl.DateTimeFormat` der Laufzeit. Ergebnis als ISO-Datum `YYYY-MM-DD`.

// `HH:MM`, wie die Einstellung gepflegt wird; `HH:MM:SS[.fff]` wird toleriert, weil PostgreSQL eine
// `time`-Spalte so zurueckgibt. Sekunden spielen fuer die Tagesgrenze keine Rolle.
const CUTOFF_PATTERN = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/;
const MS_PER_DAY = 86_400_000;

function cutoffMinutes(cutoff: string): number {
  const match = CUTOFF_PATTERN.exec(cutoff);
  const hours = match?.[1];
  const minutes = match?.[2];
  if (hours === undefined || minutes === undefined) {
    throw new RangeError('cutoff must be HH:MM');
  }
  const h = Number(hours);
  const m = Number(minutes);
  if (h > 23 || m > 59) throw new RangeError('cutoff must be a valid time of day');
  return h * 60 + m;
}

function partValue(parts: readonly Intl.DateTimeFormatPart[], type: string): number {
  const value = parts.find((p) => p.type === type)?.value;
  if (value === undefined) throw new Error(`Intl.DateTimeFormat lieferte kein Feld ${type}`);
  return Number(value);
}

export function businessDateFor(now: Date, timezone: string, cutoff = '04:00'): string {
  const cutoffAt = cutoffMinutes(cutoff);
  // h23: Stunden 00..23 (nie „24" um Mitternacht), damit der Minutenvergleich stimmt.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const localMinutes = partValue(parts, 'hour') * 60 + partValue(parts, 'minute');
  // Das Ortsdatum als UTC-Mitternacht abbilden, damit „ein Tag zurueck" eine reine Subtraktion ist
  // (keine Sommerzeit-Faelle: hier zaehlt nur das Kalenderdatum).
  let localDay = Date.UTC(
    partValue(parts, 'year'),
    partValue(parts, 'month') - 1,
    partValue(parts, 'day'),
  );
  if (localMinutes < cutoffAt) localDay -= MS_PER_DAY;
  return new Date(localDay).toISOString().slice(0, 10);
}
