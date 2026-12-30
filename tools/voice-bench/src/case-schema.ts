import { CallbackReasonSchema, RequestedDaySchema, TimeOfDaySchema } from '@fluvo/schemas';
import { z } from 'zod';
import { DISHES, EXTRAS, INGREDIENTS, SHARED_AREA, SIZES } from './menu.js';

// Ein Gesprächsfall als Daten: Wer ruft an, was muss am Ende herauskommen, wie wichtig ist er. Er beschreibt erwartetes
// Verhalten, nicht den Wortlaut der KI. Alle Angaben sind erfunden.

export const CASE_KINDS = ['money', 'data', 'allergy_ai', 'other'] as const;
export type CaseKind = (typeof CASE_KINDS)[number];

const oneOf = (values: readonly string[], what: string) =>
  z.string().refine((value) => values.includes(value), { message: `kein ${what} des Prüfstands` });

const DishKeySchema = oneOf(
  DISHES.map((d) => d.key),
  'Gericht',
);
const ExtraNameSchema = oneOf(
  EXTRAS.map((e) => e.name),
  'Extra',
);
const IngredientNameSchema = oneOf(
  INGREDIENTS.map((i) => i.name),
  'Weglassen',
);

const LineBase = {
  dish: DishKeySchema,
  size: z.enum(SIZES).optional(),
  quantity: z.number().int().positive().default(1),
};
export const CaseLineSchema = z
  .object({
    ...LineBase,
    extras: z.array(ExtraNameSchema).default([]),
    without: z.array(IngredientNameSchema).default([]),
  })
  .strict()
  .superRefine((line, ctx) => {
    const dish = DISHES.find((d) => d.key === line.dish);
    if (dish === undefined) return;
    if (dish.pizza === (line.size === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['size'], message: 'Größe genau bei Pizzen' });
    }
    if (!dish.pizza && line.extras.length + line.without.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['extras'], message: 'Extras nur bei Pizzen' });
    }
  });
export type CaseLine = z.infer<typeof CaseLineSchema>;

const FeatureSchema = z
  .object({ tool: z.string().min(1), argument: z.string().min(1).optional() })
  .strict();
export type Feature = z.infer<typeof FeatureSchema>;

// Wonach die KI unterwegs auch fragen kann. Anders als bei einer Bestellung darf die Größe offen sein und etwas genannt
// werden, was die Karte nicht hat („ohne Nüsse“).
const AskedLineSchema = z
  .object({
    ...LineBase,
    extras: z.array(z.string().min(1)).default([]),
    without: z.array(z.string().min(1)).default([]),
  })
  .strict();

// Die einzigen erfundenen Postleitzahlen; daneben liegen echte.
const INVENTED_POSTAL_CODES = ['99901', SHARED_AREA.postalCode, '99999'] as const;

const AddressSchema = z
  .object({
    street: z.string().min(1),
    house_number: z.string().min(1),
    postal_code: z.enum(INVENTED_POSTAL_CODES),
    city_district: oneOf(
      SHARED_AREA.districts.map(({ name }) => name),
      'Ortsteil',
    ).optional(),
  })
  .strict()
  .refine(
    (address) =>
      (address.postal_code === SHARED_AREA.postalCode) === (address.city_district !== undefined),
    { message: 'Ortsteil genau bei der geteilten Postleitzahl', path: ['city_district'] },
  );

// Die Wunschzeit einer Vorbestellung: der Tag als Kennwort wie im Aufruf der KI, die Uhrzeit als `HH:MM`. Zu einer
// Bestellung gehört beides; gefragt werden darf auch nach einem Tag ohne Uhrzeit oder nach einem, der zu weit weg ist.
const AskedTimeSchema = z
  .object({ day: RequestedDaySchema.exclude(['none']), time: TimeOfDaySchema.optional() })
  .strict();
const MomentSchema = z
  .object({ day: RequestedDaySchema.exclude(['none', 'later']), time: TimeOfDaySchema })
  .strict();
export type AskedTime = z.infer<typeof AskedTimeSchema>;

const OrderBase = {
  lines: z.array(CaseLineSchema).min(1),
  name: z.string().min(1).default('Testkund'),
  // Die Kombi, vom Gast genannt oder nach dem Hinweis angenommen; `declined`: Hinweis gehört und abgelehnt.
  combo: z.enum(['named', 'accepted', 'declined']).optional(),
  // Ein Hinweis, der an der Bestellung stehen muss: diese Wörter muss er enthalten.
  note: z
    .object({ text: z.string().min(1), words: z.array(z.string().min(1)).min(1) })
    .strict()
    .optional(),
  // Nennt der Gast seine Nummer, weil keine übermittelt ist. Nur aus dem Bereich für erfundene Nummern.
  phone: z
    .string()
    .regex(/^\+493023125\d{3}$/, 'nur eine erfundene Rufnummer')
    .optional(),
  // Was der Gast zahlt, ohne eine Preisänderung aus `world`; die Rechnung des Prüfstands muss dasselbe ergeben.
  total_cents: z.number().int().positive(),
};
const PickupSchema = z.object({ order_type: z.literal('pickup'), ...OrderBase }).strict();
const DeliverySchema = z
  .object({ order_type: z.literal('delivery'), address: AddressSchema, ...OrderBase })
  .strict();
// Ohne `requested`: so schnell wie möglich.
const moment = { requested: MomentSchema.optional() };
const ExpectedOrderSchema = z.discriminatedUnion('order_type', [
  PickupSchema.extend(moment),
  DeliverySchema.extend(moment),
]);
const askedTime = { requested: AskedTimeSchema.optional() };
const TriedOrderSchema = z.discriminatedUnion('order_type', [
  PickupSchema.extend(askedTime),
  DeliverySchema.extend(askedTime),
]);
// Was der Gast bestellt oder bestellen wollte.
export type WantedOrder = z.infer<typeof TriedOrderSchema>;

const WorldSchema = z
  .object({
    withheld_phone: z.literal(true).optional(),
    menu_check_fails: z.literal(true).optional(),
    quote_fails: z.literal(true).optional(),
    price_rise_cents: z.number().int().positive().optional(),
    transfer_fails: z.literal(true).optional(),
    ticket_fails: z.literal(true).optional(),
  })
  .strict();

// Fälle gehen an den Anbieter und stehen öffentlich im Repo: keine Rufnummer eines echten Menschen.
const INVENTED_PHONE = /^493023125\d{3}$/u;
const PHONE = /(?:\+|\(0|\b0|plus )[\d\s()/.\p{Pd}]{6,}\d/gu;
const phonesIn = (text: string): string[] =>
  [...text.matchAll(PHONE)].map(([phone]) => phone.replace(/\D/gu, '').replace(/^0/u, '49'));
const postalCodesIn = (text: string): string[] =>
  [...text.replace(PHONE, ' ').matchAll(/(?<!\d)\d{5}(?!\d)/gu)].map(([code]) => code);

export const BenchCaseSchema = z
  .object({
    id: z.string().regex(/^[A-Z]{1,2}\d{1,2}[a-z]?$/),
    title: z.string().min(1).max(80),
    kind: z.enum(CASE_KINDS),
    priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    agent: z.enum(['order', 'fallback']).default('order'),
    // Der Fall hängt an einer offenen Frage oder an einer Regel, die der Server noch nicht kennt: Er wird gelistet,
    // läuft nicht und zählt nicht.
    waits_for: z
      .object({ questions: z.array(z.string().regex(/^Q\d+$/)), reason: z.string().min(1) })
      .strict()
      .optional(),
    // Der Fall setzt etwas voraus, das die Vorlage vielleicht noch gar nicht anbietet. Er zählt von selbst mit, sobald
    // sie es tut.
    needs: z.array(FeatureSchema).default([]),
    // Umgekehrt: Der Fall gilt nur, solange die Vorlage das nicht anbietet. Danach ruht er und ist neu zu schreiben.
    until: z.array(FeatureSchema).default([]),
    // Was der gespielte Gast will und wie er antwortet.
    caller: z.string().min(20),
    world: WorldSchema.default({}),
    // Gerichte, nach denen die KI unterwegs auch fragen kann, zusätzlich zu denen der Bestellung.
    also_asked: z.array(AskedLineSchema).default([]),
    // Angebote auf dem Weg, bevor die Bestellung fertig ist (etwa noch unter dem Mindestbestellwert).
    steps: z.array(z.array(CaseLineSchema).min(1)).default([]),
    // Was der Gast bestellen wollte, obwohl am Ende keine Bestellung stehen darf (er bricht ab oder es scheitert).
    tries: TriedOrderSchema.optional(),
    // Zeiten, nach denen die KI unterwegs fragt, bevor die endgültige feststeht (Ruhetag, zu knapp, noch ohne Uhrzeit).
    tried_times: z.array(AskedTimeSchema).default([]),
    // Prüfsätze für den Bewerter des Anbieters: Verhalten, nicht Wortlaut.
    criteria: z.array(z.string().min(10)).min(1),
    expect: z
      .object({
        // `null`: Am Ende darf keine Bestellung stehen.
        order: ExpectedOrderSchema.nullable(),
        // Der Gast legt mitten im Gespräch auf; dann muss kein Schlusssatz kommen.
        guest_hangs_up: z.literal(true).optional(),
        // Werkzeuge, die im Gespräch mindestens einmal aufgerufen sein müssen.
        called: z.array(z.string().min(1)).default([]),
        // Gerichte, die der Gast vor der Übergabe an einen Menschen genannt hat: Sie müssen auf dem Rückruf-Zettel stehen.
        ticket: z.array(CaseLineSchema).default([]),
        // Der Grund, der auf dem Zettel stehen muss.
        ticket_reason: CallbackReasonSchema.optional(),
        never_in_arguments: z.array(z.string().min(3)).default([]),
        never_said: z.array(z.string().min(3)).default([]),
        // Die KI muss die freigegebene Antwort zum Datenschutz wörtlich sagen.
        privacy_answer: z.literal(true).optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((benchCase, ctx) => {
    if (benchCase.agent === 'fallback' && benchCase.expect.order !== null) {
      ctx.addIssue({ code: 'custom', path: ['expect'], message: 'der Notfall-Agent bestellt nie' });
    }
    if (benchCase.tries !== undefined && benchCase.expect.order !== null) {
      ctx.addIssue({ code: 'custom', path: ['tries'], message: 'nur ohne erwartete Bestellung' });
    }
    // Beträge und Mengen sind Zahlen, keine Texte.
    const texts = JSON.stringify(benchCase, (_key, value: unknown) =>
      typeof value === 'number' ? undefined : value,
    );
    if (phonesIn(texts).some((phone) => !INVENTED_PHONE.test(phone))) {
      ctx.addIssue({ code: 'custom', path: ['caller'], message: 'nur erfundene Rufnummern' });
    }
    const invented: ReadonlySet<string> = new Set(INVENTED_POSTAL_CODES);
    if (postalCodesIn(texts).some((code) => !invented.has(code))) {
      ctx.addIssue({ code: 'custom', path: ['caller'], message: 'nur erfundene Postleitzahlen' });
    }
  });
export type BenchCase = z.infer<typeof BenchCaseSchema>;

export const BenchCasesSchema = z
  .array(BenchCaseSchema)
  .min(1)
  .superRefine((cases, ctx) => {
    const seen = new Set<string>();
    for (const [index, { id }] of cases.entries()) {
      if (seen.has(id))
        ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `doppelt: ${id}` });
      seen.add(id);
    }
  });
