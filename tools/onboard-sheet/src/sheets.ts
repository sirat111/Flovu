import {
  ALLERGEN_LABELS_DE,
  ALLERGEN_SHORT_NAMES_DE,
  AllergenSchema,
  DELIVERY_SETUP_IGNORED_COLUMNS,
  DELIVERY_ZONES_REQUIRED_COLUMNS,
  DELIVERY_ZONES_SHEET,
  DeliveryZonesColumnNameSchema,
  MENU_IMPORT_SHEETS,
  OPENING_HOURS_REQUIRED_COLUMNS,
  OPENING_HOURS_SHEET,
  OpeningHoursColumnNameSchema,
  TENANT_SHEET,
  TENANT_SHEET_IGNORED_COLUMNS,
  TENANT_SHEET_REQUIRED_COLUMNS,
  TenantSheetColumnNameSchema,
  type DeliverySetupSheet,
  type ImportSheet,
} from '@fluvo/schemas';
import {
  buildWorkbook,
  type WriteCell,
  type WriteColumn,
  type WriteList,
  type WriteSheet,
} from './xlsx-write.js';

// Aufbau der Erfassungsvorlage: ein Anleitungsblatt, je Importdatei von `pnpm onboard` ein Blatt, zuletzt die offenen
// Fragen an den Kunden. Welche Spalten eine Datei hat und welche Pflicht sind, kommt aus den Schemas des Imports
// (`@fluvo/schemas`), damit Vorlage und Import nie auseinanderlaufen; ein Test gleicht die Spalten ab.

export type CustomerCsv = typeof TENANT_SHEET | ImportSheet | DeliverySetupSheet;

export type DataSheetName =
  | 'Stammdaten'
  | 'Kategorien'
  | 'Gerichte'
  | 'Extras'
  | 'Pflichtauswahl'
  | 'Lieferzonen'
  | 'Öffnungszeiten';

export const GUIDE_SHEET = 'Anleitung';
export const QUESTIONS_SHEET = 'Offene Fragen';

// Steht dieses Wort am Anfang der Spalte „Hinweis“, ist die Zeile ein Beispiel der Vorlage. Der Umwandler lehnt ab,
// solange eines übrig ist: Sonst landete ein erfundenes Gericht auf der Karte eines echten Restaurants.
export const EXAMPLE_MARK = 'BEISPIEL';
export const NOTE_COLUMN = 'Hinweis';

// Die Vorlage im Repo; ein Test hält sie gleich mit dem, was `templateWorkbook()` erzeugt.
export const TEMPLATE_PATH = 'docs/vorlagen/erfassung/erfassungsvorlage.xlsx';

export interface DataSheetSpec {
  readonly sheet: DataSheetName;
  readonly file: CustomerCsv;
  // Spalten der Vorlage, in ihrer Reihenfolge.
  readonly columns: readonly WriteColumn[];
  // Pflichtspalten des Imports.
  readonly required: readonly string[];
  // Spalten, deren Zelle in keiner Zeile leer sein darf: nur, was der Import ausnahmslos ablehnt. „Von“ und „Bis“ fehlen
  // bei einer Zeile „Feiertag“ zu Recht; an den übrigen Tagen prüft sie der Probelauf.
  readonly neverBlank: readonly string[];
  // Preisspalten, von denen je Zeile mindestens eine gefüllt sein muss. Welche, hängt an den Größen der Kategorie und
  // ist Sache des Probelaufs.
  readonly prices?: readonly string[];
  // Erlaubte Spalten, die der Import nicht liest.
  readonly unread: readonly string[];
  // Alle Spalten, die der Import kennt.
  readonly allowed: readonly string[];
  // Ohne Zeilen bleibt die Datei weg; der Import lässt diesen Teil dann unberührt.
  readonly optional: boolean;
  readonly lists?: readonly WriteList[];
}

const col = (header: string, width: number): WriteColumn => ({ header, width });
const menu = (file: ImportSheet) => MENU_IMPORT_SHEETS[file];
const allowedMenu = (file: ImportSheet): readonly string[] => [
  ...menu(file).columns,
  ...menu(file).optional,
  ...menu(file).ignored,
];

const SIZES = ['Größe 1', 'Größe 2', 'Größe 3', 'Größe 4'] as const;

export const DATA_SHEETS: readonly DataSheetSpec[] = [
  {
    sheet: 'Stammdaten',
    file: TENANT_SHEET,
    columns: [
      col('Name', 36),
      col('Zeitzone', 16),
      col('Tagesgrenze', 12),
      col('Straße und Hausnummer', 26),
      col('PLZ', 8),
      col('Ort', 18),
      col('Telefon', 18),
      col('Durchstellnummer', 18),
      col(NOTE_COLUMN, 60),
    ],
    required: TENANT_SHEET_REQUIRED_COLUMNS,
    neverBlank: TENANT_SHEET_REQUIRED_COLUMNS,
    unread: TENANT_SHEET_IGNORED_COLUMNS,
    allowed: [...TenantSheetColumnNameSchema.options, ...TENANT_SHEET_IGNORED_COLUMNS],
    optional: false,
    lists: [{ column: 1, values: ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich'] }],
  },
  {
    sheet: 'Kategorien',
    file: 'kategorien.csv',
    columns: [
      col('Reihenfolge', 12),
      col('Kategorie', 22),
      ...SIZES.map((s) => col(s, 10)),
      col(NOTE_COLUMN, 60),
    ],
    required: menu('kategorien.csv').columns,
    neverBlank: ['Reihenfolge', 'Kategorie'],
    unread: menu('kategorien.csv').ignored,
    allowed: allowedMenu('kategorien.csv'),
    optional: false,
  },
  {
    sheet: 'Gerichte',
    file: 'gerichte.csv',
    columns: [
      col('Kategorie', 16),
      col('Nr.', 6),
      col('Name', 30),
      col('Beschreibung', 24),
      ...SIZES.map((s) => col(`Preis ${s}`, 10)),
      col('Allergene', 28),
      col('Steuersatz', 10),
      col('Zutaten', 28),
      col('Ausgleich', 10),
      col('Pflichtauswahl', 18),
      col('Extras-Gruppe', 20),
      col('Zusatzstoffe', 14),
      col('Kennzeichnung', 14),
      col(NOTE_COLUMN, 50),
    ],
    required: menu('gerichte.csv').columns,
    neverBlank: ['Kategorie', 'Name', 'Allergene', 'Steuersatz'],
    prices: SIZES.map((s) => `Preis ${s}`),
    unread: menu('gerichte.csv').ignored,
    allowed: allowedMenu('gerichte.csv'),
    optional: false,
    lists: [{ column: 9, values: ['7 %', '19 %'] }],
  },
  {
    sheet: 'Extras',
    file: 'extras.csv',
    columns: [
      col('Extras-Gruppe', 20),
      col('Extra', 24),
      ...SIZES.map((s) => col(`Aufpreis ${s}`, 10)),
      col('Gilt für', 20),
      col(NOTE_COLUMN, 50),
    ],
    required: menu('extras.csv').columns,
    neverBlank: ['Extras-Gruppe', 'Extra'],
    unread: menu('extras.csv').ignored,
    allowed: allowedMenu('extras.csv'),
    optional: true,
  },
  {
    sheet: 'Pflichtauswahl',
    file: 'pflichtauswahl.csv',
    columns: [
      col('Wahlgruppe', 20),
      col('Auswahl', 24),
      col('Aufpreis', 10),
      col('Gilt für', 20),
      col(NOTE_COLUMN, 50),
    ],
    required: menu('pflichtauswahl.csv').columns,
    neverBlank: ['Wahlgruppe', 'Auswahl'],
    unread: menu('pflichtauswahl.csv').ignored,
    allowed: allowedMenu('pflichtauswahl.csv'),
    optional: true,
  },
  {
    sheet: 'Lieferzonen',
    file: DELIVERY_ZONES_SHEET,
    columns: [
      col('Ortsteil', 24),
      col('PLZ', 8),
      col('Mindestbestellwert', 18),
      col('Liefergebühr', 12),
      col('Lieferzeit', 10),
      col(NOTE_COLUMN, 60),
    ],
    required: DELIVERY_ZONES_REQUIRED_COLUMNS,
    neverBlank: DELIVERY_ZONES_REQUIRED_COLUMNS,
    unread: DELIVERY_SETUP_IGNORED_COLUMNS,
    allowed: [...DeliveryZonesColumnNameSchema.options, ...DELIVERY_SETUP_IGNORED_COLUMNS],
    optional: true,
  },
  {
    sheet: 'Öffnungszeiten',
    file: OPENING_HOURS_SHEET,
    columns: [col('Tag', 10), col('Von', 8), col('Bis', 8), col(NOTE_COLUMN, 70)],
    required: OPENING_HOURS_REQUIRED_COLUMNS,
    neverBlank: ['Tag'],
    unread: DELIVERY_SETUP_IGNORED_COLUMNS,
    allowed: [...OpeningHoursColumnNameSchema.options, ...DELIVERY_SETUP_IGNORED_COLUMNS],
    optional: true,
  },
];

export const QUESTION_COLUMN = 'Frage an den Kunden';
export const ANSWER_COLUMN = 'Antwort';
export const QUESTION_COLUMNS: readonly WriteColumn[] = [
  col('Blatt', 16),
  col('Zeile', 8),
  col(QUESTION_COLUMN, 50),
  col(ANSWER_COLUMN, 40),
  col('Geklärt am', 12),
  col(NOTE_COLUMN, 50),
];

export type SheetContent = Readonly<
  Record<DataSheetName | typeof QUESTIONS_SHEET, readonly (readonly WriteCell[])[]>
>;

const ex = (note: string): string => `${EXAMPLE_MARK} – löschen. ${note}`;

// Beispielzeilen der leeren Vorlage, erfunden und erkennbar unecht (wie docs/vorlagen/speisekarte-import/).
export const TEMPLATE_EXAMPLES: SheetContent = {
  Stammdaten: [
    [
      'Testpizzeria Beispiel (erfunden)',
      'Europe/Berlin',
      '04:00',
      'Teststraße 1',
      '00000',
      'Testhausen',
      '+49 30 23125 000',
      '+49 30 23125 001',
      ex(
        'Genau eine Zeile. Tagesgrenze = Uhrzeit, ab der eine Bestellung zum neuen Geschäftstag zählt; Adresse und Telefon stehen im Fuß des Bons und dürfen leer bleiben. Durchstellnummer = zweite Nummer, an die die KI Gäste durchstellt, etwa wenn das Tablet nicht erreichbar ist, derzeit auch außerhalb der Öffnungszeit; Pflicht, nicht das Telefon',
      ),
    ],
  ],
  Kategorien: [
    [
      '1',
      'Pizza',
      '26 cm',
      '32 cm',
      '',
      '',
      ex('Reihenfolge als ganze Zahl; Größen von links ohne Lücke'),
    ],
    ['2', 'Nudeln', '', '', '', '', ex('Ohne Größen: in Gerichte nur Preis Größe 1')],
    ['3', 'Getränke', '0,33 l', '1,0 l', '', '', ex('')],
  ],
  Gerichte: [
    [
      'Pizza',
      '1',
      'Pizza Testpizzeria Margherita',
      '',
      '7,50',
      '9,50',
      '',
      '',
      'Gluten, Milch',
      '7 %',
      'Tomatensoße, Mozzarella',
      '0,50',
      '',
      'Pizza-Extras',
      '',
      '',
      ex('Ausgleich = Preisnachlass je weggelassener Zutat'),
    ],
    [
      'Pizza',
      '2a',
      'Pizza Testpizzeria Klein',
      '',
      '6,00',
      '',
      '',
      '',
      'Gluten, Milch',
      '7 %',
      '',
      '',
      '',
      'Pizza-Extras',
      '',
      '',
      ex('Leere Preiszelle = in dieser Größe nicht erhältlich'),
    ],
    [
      'Nudeln',
      '10',
      'Nudeln Testpizzeria',
      '',
      '9,90',
      '',
      '',
      '',
      'Gluten, Eier',
      '7 %',
      '',
      '',
      'Nudelsorte, Soße',
      '',
      '',
      '',
      ex('Pflichtauswahl kommagetrennt, Namen wie im Blatt Pflichtauswahl'),
    ],
    [
      'Getränke',
      '50',
      'Testwasser',
      '',
      '',
      '2,50',
      '',
      '',
      'keine',
      '19 %',
      '',
      '',
      '',
      '',
      '',
      '',
      ex('Ohne Allergene steht „keine“ da; leer ist ein Fehler'),
    ],
  ],
  Extras: [
    [
      'Pizza-Extras',
      'Extra Käse',
      '1,00',
      '1,50',
      '',
      '',
      'Pizza',
      ex('Gruppenname in jeder Zeile; Aufpreis je Größe'),
    ],
    ['Pizza-Extras', 'Oliven', '0,80', '1,20', '', '', 'Pizza', ex('')],
  ],
  Pflichtauswahl: [
    ['Nudelsorte', 'Spaghetti', '', 'Nudeln', ex('Leerer Aufpreis = 0')],
    ['Nudelsorte', 'Vollkorn-Penne', '0,50', 'Nudeln', ex('')],
    ['Soße', 'Tomate', '', 'Nudeln', ex('')],
  ],
  Lieferzonen: [
    [
      'Musterdorf',
      '00001',
      '15,00',
      '2,50',
      '45',
      ex('Je Zeile ein Ortsteil mit genau einer PLZ; Beträge in Euro, Lieferzeit in Minuten'),
    ],
    [
      'Beispielhausen',
      '00002',
      '20,00',
      '3,50',
      '',
      ex('Lieferzeit leer = keine Lieferzeit gepflegt'),
    ],
  ],
  Öffnungszeiten: [
    [
      'Mo-Fr',
      '11:00',
      '14:30',
      ex('Je Zeile ein Fenster für einen Tag (Mo) oder einen Bereich (Mo-Fr)'),
    ],
    [
      'Sa',
      '17:00',
      '01:00',
      ex(
        'Bis darf nach Mitternacht liegen, nicht aber hinter der Tagesgrenze; ein Tag ohne Zeile ist Ruhetag',
      ),
    ],
  ],
  [QUESTIONS_SHEET]: [
    [
      'Gerichte',
      '3',
      'Ist die Soße vegan?',
      '',
      '',
      ex('Je Lücke eine Frage; der Umwandler arbeitet erst, wenn jede Frage eine Antwort hat'),
    ],
  ],
};

const h = (text: string): WriteCell => ({ text, style: 'heading' });

function guideRows(): readonly (readonly WriteCell[])[] {
  const allergens = AllergenSchema.options
    .map((k) => {
      const short = ALLERGEN_SHORT_NAMES_DE[k];
      const label = ALLERGEN_LABELS_DE[k];
      return short === label ? label : `${label} (${short})`;
    })
    .join(', ');
  return [
    [h('Erfassung eines neuen Restaurants')],
    [
      'Diese Datei ist die Quelle für die Einrichtung mit pnpm onboard. Kundendaten bleiben im Kunden-Ordner außerhalb des Repos, nie in Git und nie in einer Agenten-Sitzung mit Personendaten.',
    ],
    [''],
    [h('So geht es')],
    [
      '1. Je Kunde eine eigene Kopie im Kunden-Ordner anlegen: pnpm --silent onboard:template --out "<Kunden-Ordner>\\erfassung.xlsx"',
    ],
    [
      '2. In jedem Blatt die grauen BEISPIEL-Zeilen löschen und die echten Angaben eintragen. Die Kopfzeile (Teal) nie ändern, keine Spalten einfügen.',
    ],
    [
      '3. Alles als Text eintragen. Die Spalten sind als Text formatiert, damit Excel keine führende Null streicht (PLZ 01067) und kein Komma umdeutet (7,50). Aus anderen Dateien nur mit „Werte einfügen“ übernehmen; Formeln nimmt der Umwandler nicht an.',
    ],
    [
      '4. Was fehlt oder unsicher ist: Zelle gelb färben und eine Frage im Blatt „Offene Fragen“ eintragen. Was flovu so nicht abbilden kann: Zelle rot färben, ebenfalls mit Frage.',
    ],
    [
      '5. Fragen mit dem Kunden klären. Die Antwort kommt in die Spalte „Antwort“, der richtige Wert in die gelbe oder rote Zelle.',
    ],
    [
      '6. Umwandeln: pnpm --silent onboard:convert --file "<Kunden-Ordner>\\erfassung.xlsx" --dir "<Kunden-Ordner>". Solange eine BEISPIEL-Zeile, eine Frage ohne Antwort oder eine leere Pflichtangabe übrig ist, schreibt er nichts und nennt Blatt und Zelle.',
    ],
    [
      '7. Probelauf: pnpm --silent onboard --dir "<Kunden-Ordner>". Meldungen nennen die Datei (gerichte.csv = Blatt Gerichte) und dieselbe Zeilennummer wie hier in Excel.',
    ],
    [
      '8. Erst jetzt schriftlich bestätigen lassen, und zwar genau die Fassung, die den Probelauf bestanden hat (Übergabe-Checkliste docs/onboarding-checkliste.md). Ändert sich danach etwas: noch einmal umwandeln, Probelauf und neu bestätigen lassen.',
    ],
    [''],
    [h('Farben')],
    [
      {
        text: 'Gelb: Lücke. Angabe fehlt oder ist unsicher; die Frage steht unter „Offene Fragen“.',
        style: 'yellow',
      },
    ],
    [
      {
        text: 'Rot: geht so nicht. flovu kann es (noch) nicht abbilden; die Frage steht unter „Offene Fragen“.',
        style: 'red',
      },
    ],
    [
      'Teal: Kopfzeile, nicht ändern. Grau und kursiv: Beispielzeile, löschen. Die Farben liest der Umwandler nicht; maßgeblich sind die Antworten unter „Offene Fragen“.',
    ],
    [''],
    [h('Die Blätter')],
    [
      'Stammdaten (restaurant.csv): genau eine Zeile. Zeitzone als Gebiet/Ort (Europe/Berlin). Tagesgrenze als HH:MM, meist 04:00, nie 02:00 bis 02:59. Adresse und Telefon stehen im Fuß des Bons und dürfen leer bleiben. Durchstellnummer ist Pflicht: die zweite Nummer, an die die KI Gäste durchstellt, etwa wenn das Tablet nicht erreichbar ist, derzeit auch außerhalb der Öffnungszeit; nicht dieselbe wie das Telefon. Nur die Nummer eintragen, alles andere in die Spalte „Hinweis“, dort ohne Personennamen.',
    ],
    [
      'Kategorien (kategorien.csv): Reihenfolge als ganze Zahl, je Kategorie eine andere. Größen von links ohne Lücke; ohne Größen hat ein Gericht nur einen Preis (Preis Größe 1).',
    ],
    [
      'Gerichte (gerichte.csv): Preise mit Komma (7,50). Leere Preiszelle = in dieser Größe nicht erhältlich. Allergene sind Pflicht, ohne Allergene steht „keine“ da. Steuersatz 7 % oder 19 %, nur ein Vorschlag, den die Steuerberaterin prüft. Zutaten, Pflichtauswahl und Extras-Gruppe kommagetrennt. Beschreibung, Zusatzstoffe und Kennzeichnung werden erfasst, aber noch nicht übernommen.',
    ],
    [
      `Erlaubte Allergene: ${allergens}. Andere Zeichen der Karte (Buchstaben, Ziffern) hier in Namen übersetzen; Zusatzstoffe gehören in die eigene Spalte.`,
    ],
    [
      'Extras (extras.csv, darf leer bleiben): Gruppenname in jeder Zeile. Ein Extra braucht einen Aufpreis in jeder Größe, in der ein Gericht der Gruppe einen Preis hat. „Gilt für“ ist nur eine Gedächtnisstütze.',
    ],
    [
      'Pflichtauswahl (pflichtauswahl.csv, darf leer bleiben): Gruppenname in jeder Zeile, leerer Aufpreis = 0.',
    ],
    [
      'Lieferzonen (lieferzonen.csv, darf leer bleiben): je Ortsteil eine Zeile mit genau einer PLZ. Mindestbestellwert und Liefergebühr in Euro (auch 0), Lieferzeit in Minuten im Zeitraster des Restaurants (z. B. 30 oder 45, nicht 37). Leer: Der Inhaber pflegt die Zonen selbst.',
    ],
    [
      'Öffnungszeiten (oeffnungszeiten.csv, darf leer bleiben): Tag Mo bis So oder ein Bereich wie Mo-Fr, Zeiten als HH:MM. Ein Tag ohne Zeile ist Ruhetag. Feiertage und einzelne geschlossene Tage trägt der Inhaber im Inhaber-Bereich ein.',
    ],
    [
      'Offene Fragen: je Lücke eine Zeile mit Blatt, Zeile und Frage. Geklärt ist sie mit einer Antwort; dazu das Datum der Antwort.',
    ],
  ];
}

function sheetsOf(content: SheetContent, examples: boolean): WriteSheet[] {
  return [
    { name: GUIDE_SHEET, columns: [], rows: guideRows() },
    ...DATA_SHEETS.map((spec): WriteSheet => ({
      name: spec.sheet,
      columns: spec.columns,
      rows: content[spec.sheet],
      examples,
      ...(spec.lists === undefined ? {} : { lists: spec.lists }),
    })),
    { name: QUESTIONS_SHEET, columns: QUESTION_COLUMNS, rows: content[QUESTIONS_SHEET], examples },
  ];
}

export function templateWorkbook(): Uint8Array {
  return buildWorkbook(sheetsOf(TEMPLATE_EXAMPLES, true));
}

// Eine ausgefüllte Vorlage, für Tests und die Vorführung.
export function filledWorkbook(content: SheetContent): Uint8Array {
  return buildWorkbook(sheetsOf(content, false));
}
