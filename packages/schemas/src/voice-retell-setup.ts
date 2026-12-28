import { z } from 'zod';
import type { CallbackReason } from './callback-ticket.js';
import { ComboAnswerSchema, type SummaryPartNumber, type SummaryParts } from './order-checks.js';
import { OrderTypeSchema } from './order-type.js';

// Die Einrichtung eines Agenten bei Retell als Daten (Doku-Spiegel des Studios, Stand 2026-12-02): Gesprächsablauf
// (`create-conversation-flow`) und Agent-Einstellungen (`create-agent`). Erzeugt wird sie im Retell-Adapter aus einer
// `AgentSpec`; geprüft gegen die Leitplanken R1–R14 des Studios. Nur die Felder, die fluvo setzt oder prüft, sind
// typisiert; weitere Retell-Felder dürfen dabei sein. Die ID des Ablaufs am Agenten setzt erst der Abgleich.

// Retell nimmt höchstens so viele Hörhilfe-Wörter je Liste, am Agenten wie an einem Knoten.
export const RETELL_MAX_BOOSTED_KEYWORDS = 100;

// Die Namen der Karte in den Anweisungen der KI (ADR 0068 Punkt 3, Nachtrag 2026-12-23): Gerichte und Größen stehen als
// Daten im Knoten der Aufnahme, jede Art in einer eigenen Zeile mit festem Anfang. Bauer und Prüfliste lesen den Anfang
// von hier: Die Prüfliste blendet diese Zeilen aus ihren Text-Regeln (Preis, Rufnummer, Testwert) aus, denn „0,33 l“
// oder „Pizza Nr. 12“ ist ein Name, kein Preis und keine Nummer.
export const RETELL_MENU_DISH_PREFIX = 'Gerichte auf der Karte: ';
export const RETELL_MENU_SIZE_PREFIX = 'Größen auf der Karte: ';

// Obergrenze der Namensliste im Prompt, in Zeichen über beide Zeilen zusammen (ADR 0068 Nachtrag 2026-12-23): rund 200
// Gerichte passen, das sind grob 1.200 Token. Retell rechnet über 4.000 Token je Anfrage anteilig mehr ab und zählt dabei
// Anweisungen, Funktionen und den bisherigen Gesprächsverlauf mit; eine große Karte kann ein Gespräch also teurer
// machen, die Grenze hält das klein. Eine größere Karte entfällt ganz, nie halb: Sonst hielte die KI fehlende Gerichte
// für nicht vorhanden.
export const RETELL_MENU_NAMES_PROMPT_MAX_CHARS = 4_000;

// Die festen Werte der Einrichtung an einer Stelle: Die Vorlage im Adapter setzt sie, die Prüfliste prüft gegen sie.
// So prüft die Prüfliste nicht gegen den Bauer selbst. Jede Änderung braucht eine neue Vorlagen-Version (ADR 0068).

// S1, KI-Ansage, wörtlich und als erster Satz ([FEST 14], AI Act Art. 50). Kurz, damit der Gast schnell bestellen kann;
// dass er mit einer KI spricht, hört er trotzdem als Erstes.
export const RETELL_GREETING =
  'KI-Assistent von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?';

// S27, Datenschutz-Kurzhinweis in der KI-Ansage, und S28, derselbe Text als Antwort auf Fragen zu Datenschutz oder
// Aufzeichnung. Je Restaurant zuschaltbar; bis zur Antwort des Anwalts aus.
export const RETELL_PRIVACY_TEXT =
  'Ihre Angaben nutzt {{restaurant_name}} nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.';

// Fester Name jedes Bestell-Agenten, ohne Restaurantnamen: Warnmails von Retell nennen den Agenten.
export const RETELL_AGENT_NAME = 'fluvo Bestellung';

// Fester Name jedes Notfall-Agenten, ohne Restaurantnamen und verschieden vom Bestell-Agenten.
export const RETELL_FALLBACK_AGENT_NAME = 'flovu Notfall';

// S16, KI-Ansage des Notfall-Agenten (texte.md S16): KI-Hinweis mit Restaurantname, danach der feste Datenschutzhinweis
// (S27, wenn eingeschaltet), danach die Ankündigung des Durchstellens. Weil der Notfall-Agent gerade dann läuft, wenn der
// Server keine Variablen liefert, stehen Name und Hinweis fest im Text (kein `{{…}}`); Bauer und Prüfliste setzen den Namen
// darum selbst zwischen diese beiden Stücke.
export const RETELL_FALLBACK_GREETING_PREFIX = 'KI-Assistent von ';
export const RETELL_FALLBACK_GREETING_SUFFIX =
  'Ich kann gerade keine Bestellung aufnehmen und verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.';

// Pfade am Server; der Ursprung kommt aus der `AgentSpec`.
export const RETELL_FUNCTIONS_PATH = '/api/voice/retell/functions';
export const RETELL_EVENTS_PATH = '/api/voice/retell/events';

// Harte Fristen des Servers ab Eingang eines Funktionsaufrufs, Lesen des Bodys und Nachschlagen des Agenten
// eingeschlossen. Sie stehen hier, weil die Prüfliste sie mit der Wartezeit bei Retell vergleicht: Retell wartet je
// Versuch mindestens 1 s länger, damit die Antwort des Servers (Übergabe bzw. 503) Retell noch erreicht.
// Eine Prüfung antwortet nach der Frist „an einen Menschen übergeben“.
export const VOICE_FUNCTION_DEADLINE_MS = 2_000;
// `create_order` wartet an mehr Stellen als eine Prüfung (ADR 0070 Punkt 4). Nach der Frist antwortet der Server 503,
// Retell wiederholt, und die Wiederholung findet eine inzwischen angelegte Bestellung über die Nummer des Angebots.
export const VOICE_CREATE_ORDER_DEADLINE_MS = 6_000;
// Abstand zwischen der Frist des Servers und der Wartezeit bei Retell.
export const RETELL_FUNCTION_TIMEOUT_MARGIN_MS = 1_000;

// `create_order` in der Vorlage (ADR 0070): Die Vorlage kommt vom Server, deshalb schreibt die Prüfliste ihre Form fest,
// statt Sätze nach Wörtern zu beurteilen. Nach dem Ja auf einen der beiden Zusammenfassungs-Sätze ruft genau ein
// Funktionsknoten `create_order`; danach spricht nur noch einer der freigegebenen Sätze unten.

// Die Variablen, in die Retell die Antwort von `create_order` ablegt, und die des Ausführungsstatus. Feste Namen, damit
// die Kanten des Funktionsknotens und die Sätze genau diese Werte lesen.
export const RETELL_ORDER_VARIABLES = {
  ok: 'create_ok',
  next: 'create_next',
  outcome: 'create_outcome',
  say: 'create_say',
  status: 'create_status',
} as const;

// Die Variablen, in die Retell die Antwort von `quote_order` und dessen Ausführungsstatus ablegt. Die Vorlage verzweigt
// danach; die Prüfliste verlangt, dass die Zusammenfassung nur auf `ok == true` und `next == proceed` folgt und ein
// `status == failure` vorher abgefangen ist.
export const RETELL_QUOTE_VARIABLES = {
  ok: 'quote_ok',
  next: 'quote_next',
  error: 'quote_error',
  say: 'quote_say',
  status: 'quote_status',
} as const;

// Woher Nummer und Zusammenfassung des Angebots kommen: genau aus diesen Feldern der Antwort des Servers, bei
// `quote_order` wie bei `create_order` (ADR 0070). Ein Werkzeug setzt beide oder keine.
export const RETELL_QUOTE_VARIABLE_FIELDS = {
  quote_id: 'result.quote_id',
  quote_summary: 'summary',
} as const;

// Woher Erfolg und nächster Schritt des Angebots kommen: genau aus diesen Feldern der Antwort von `quote_order`. Die
// Kanten nach dem Angebot verzweigen danach; kein anderes Werkzeug, kein Sprachmodell und kein Standardwert setzt sie.
export const RETELL_QUOTE_OUTCOME_FIELDS = {
  [RETELL_QUOTE_VARIABLES.ok]: 'ok',
  [RETELL_QUOTE_VARIABLES.next]: 'result.next_step',
} as const;

// Womit das Vorlesen beginnt und die Teile einer großen Bestellung, genau aus diesen Feldern der Antwort von
// `quote_order`; wie Erfolg und nächster Schritt setzt sie nichts anderes. `part_1` ist der letzte Teil vor der
// Zusammenfassung.
export const RETELL_QUOTE_START_VARIABLE = 'quote_start';
export const RETELL_QUOTE_PART_FIELDS = {
  [RETELL_QUOTE_START_VARIABLE]: 'summary_parts.start',
  quote_part_1: 'summary_parts.part_1',
  quote_part_2: 'summary_parts.part_2',
  quote_part_3: 'summary_parts.part_3',
  quote_part_4: 'summary_parts.part_4',
  quote_part_5: 'summary_parts.part_5',
  quote_part_6: 'summary_parts.part_6',
} as const satisfies Readonly<Record<string, `summary_parts.${keyof SummaryParts}`>>;

// Was `create_order` aus seiner Antwort ablegt, vollständig: Variable und Feld der Antwort. Die festen Variablen lesen
// die Kanten und Sätze nach dem Anlegen; dazu das neue Angebot für `requote`.
export const RETELL_ORDER_RESPONSE_VARIABLES = {
  [RETELL_ORDER_VARIABLES.ok]: 'ok',
  [RETELL_ORDER_VARIABLES.next]: 'result.next_step',
  [RETELL_ORDER_VARIABLES.outcome]: 'result.outcome',
  [RETELL_ORDER_VARIABLES.say]: 'say',
  ...RETELL_QUOTE_VARIABLE_FIELDS,
} as const;

const ORDER_SAY = `{{${RETELL_ORDER_VARIABLES.say}}}`;

// Steht an jeder Bedingung, die im Gespräch weiterführt. Retell prüft die Wege, bevor die KI antwortet: Nennt der Gast mit
// dem Ja zum ersten Mal eine Allergie, muss er erst hören, dass die Küche davon nichts erfährt. Eine schon besprochene
// hält kein Ja auf.
export const RETELL_NO_NEW_ALLERGY_CONDITION =
  'Eine Allergie oder Unverträglichkeit, von der vorher noch keine Rede war, nennt er in seiner letzten Antwort nicht.';

// Bedingung der Ja-Kante nach der Zusammenfassung: Nur dieses Ja legt an.
export const RETELL_ORDER_YES_CONDITION = `Der Gast stimmt der Zusammenfassung ausdrücklich zu und will nichts ändern, zum Beispiel „ja", „passt", „genau so", „bitte bestellen". ${RETELL_NO_NEW_ALLERGY_CONDITION}`;

// S2, die Zusammenfassung des Servers mit der Bestätigungsfrage. Der Satz des Servers beginnt selbst mit „Ich fasse
// zusammen:“ und nennt die Summe.
export const RETELL_ORDER_SUMMARY_TEXT = '{{quote_summary}} Soll ich das so bestellen?';

// Ein Teil einer großen Bestellung, wörtlich der Text des Servers, mit einer Frage danach. Nur die Zusammenfassung am
// Ende fragt nach dem Ja, das bestellt.
export const retellOrderPartText = (part: SummaryPartNumber): string =>
  `{{quote_part_${part}}} Stimmt das so weit?`;
// Bedingung der Kante vom einen Teil zum nächsten.
export const RETELL_ORDER_PART_YES_CONDITION = `Der Gast ist mit diesem Teil einverstanden und will nichts ändern, zum Beispiel „ja", „stimmt", „passt", „weiter". ${RETELL_NO_NEW_ALLERGY_CONDITION}`;

// S3, die neue Zusammenfassung nach einer Preisänderung (`requote`): erst der Satz des Servers, dass sich etwas geändert
// hat, dann wie S2. Der Gast muss noch einmal ausdrücklich Ja sagen.
export const RETELL_ORDER_REQUOTE_TEXT = `${ORDER_SAY} {{quote_summary}} Soll ich das so bestellen?`;

// S4, der Hinweis auf eine günstigere Kombi: der Satz des Servers mit Name und Ersparnis, dann die Frage. Der Server sagt
// ihn höchstens einmal je Gespräch (ADR 0065, Nachtrag zur Telefon-KI).
export const RETELL_COMBO_HINT_TEXT = `Übrigens: {{${RETELL_QUOTE_VARIABLES.say}}} Möchten Sie das Angebot nehmen?`;

// Eine Wunschzeit nimmt das Angebot nicht an. Der Gast hört das, bevor er bestellt, statt dass seine Zeit still wegfällt.
// Die Frage klingt nicht nach der, auf deren Ja angelegt wird: Sonst legte er nach seinem „Ja“ hier womöglich auf.
export const RETELL_NO_DESIRED_TIME_TEXT =
  'Eine Wunschzeit kann ich am Telefon gerade nicht annehmen. Passt es auch so schnell wie möglich?';

// Die Antwort des Gastes auf S4. Ein Extraktionsknoten legt sie ab, `quote_order` bekommt sie fest eingesetzt; welche
// Kombi gemeint ist, weiß nur der Server. Leer, solange es keinen Hinweis gab.
export const RETELL_COMBO_ANSWER_VARIABLE = 'combo_answer';
// Wonach das Modell „ja“ oder „nein“ ablegt, im festen Wortlaut. Gelesen wird das ganze Gespraech; zaehlen darf nur die
// letzte Aussage, sonst bliebe ein „ja“ stehen, das der Gast zurueckgenommen hat.
export const RETELL_COMBO_ANSWER_DESCRIPTION =
  'Es zählt nur, was der Gast zuletzt zum Angebot gesagt hat: ja, wenn er es nehmen will; nein, wenn er es nicht oder nicht mehr will oder es unklar ist.';

// S8, Warten beim Anlegen. Er sagt nichts über den Ausgang, denn der steht beim Sprechen noch nicht fest.
export const RETELL_ORDER_WAIT_TEXT = 'Einen Moment, ich gebe die Bestellung durch.';

// Der Kern hat die Bestellung nach dem Ja abgelehnt. Der Satz kommt vor dem Grund: Nach „ich gebe die Bestellung durch“
// hielte ein Gast, der jetzt auflegt, sie sonst für angenommen.
export const RETELL_ORDER_REJECTED_TEXT =
  'Das ging leider nicht durch. Bestellt ist noch nichts, ich prüfe kurz, woran es liegt.';

// S9, Abschluss: Der Satz des Servers sagt, dass die Bestellung aufgenommen ist, und nennt die vorgelesene Zeit.
export const RETELL_END_ORDERED = `${ORDER_SAY} Auf Wiederhören!`;

// ---------- Übergabe an einen Menschen (ADR 0074) ----------

// Kommt die KI nicht weiter oder will der Gast einen Menschen, legt sie zuerst den Rückruf-Zettel an
// (`escalate_to_human`) und stellt dann kalt an die zweite Nummer durch, auch wenn der Zettel nicht zustande kam. Einen
// Rückruf sagt sie nur zu, wenn der Zettel offen ist und eine Rückrufnummer trägt.

// Die festen Sätze der Übergabe.
export const RETELL_HANDOVER_TEXTS = {
  // Womit die KI eine Übergabe anbietet. Der einzige Satz übers Verbinden, den sie selbst sprechen darf: Das Ja darauf
  // führt in die Übergabe, versprochen ist damit nichts.
  question: 'Soll ich Sie mit dem Restaurant verbinden?',
  // S11, Warten, während der Zettel entsteht.
  wait: 'Einen Moment bitte.',
  // Nach dem Ja hört der Gast stattdessen, wie es um seine Bestellung steht.
  //
  // Ausgang unklar (Ausführungsstatus `failure`, `ok == false`, jede unerwartete Antwort): Die Bestellung kann angelegt
  // sein oder nicht. Der Satz sagt keins von beiden; ein Gast, dem „nicht angelegt“ gesagt wird, bestellt sonst ein
  // zweites Mal.
  unclear:
    'Die Bestätigung kommt gerade nicht durch. Ob Ihre Bestellung angekommen ist, kann ich Ihnen leider nicht sagen.',
  // Der Anruf hat schon eine Bestellung (`already_ordered`); ändern darf nur ein Mensch.
  alreadyOrdered: 'Ihre Bestellung ist bereits aufgenommen.',
  // Der Server hat nach dem Ja nichts angelegt und will übergeben.
  notOrdered:
    'Ihre Bestellung kann ich am Telefon leider nicht abschließen. Es ist nichts bestellt.',
  // S29 und S30, die Ankündigung am Durchstell-Knoten: mit offenem Zettel samt Rückrufnummer, sonst ohne Rückruf.
  callback:
    'Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, ruft man Sie zurück.',
  noCallback:
    'Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.',
  // S14, Durchstellen gescheitert, der Rückruf bleibt.
  transferFailedCallback:
    'Das Durchstellen hat leider nicht geklappt. Es ruft Sie jemand vom Restaurant zurück. Auf Wiederhören!',
  // S15, Durchstellen gescheitert, und niemand ruft zurück: beim Bestell-Agenten ohne offenen Zettel mit Rückrufnummer,
  // beim Notfall-Agenten immer.
  transferFailed:
    'Das Durchstellen hat leider nicht geklappt. Bitte rufen Sie später noch einmal an. Auf Wiederhören!',
} as const;

export const RETELL_HANDOVER = {
  // Die zweite Nummer des Restaurants. Der Server gibt sie je Anruf vor dem Abheben mit; in der Einrichtung bei Retell
  // steht nur dieser Name (ADR 0067).
  numberVariable: 'transfer_number',
  // Woran Retell ein gescheitertes Durchstellen erkennt: Die Kante trägt genau diesen Text.
  transferFailedCondition: 'Transfer failed',
  // Warum übergeben wird, aus fester Liste. `allergy` fehlt: Eine Allergie ist eine Gesundheitsangabe und kommt nicht
  // auf den Zettel. Fest aufgezählt statt aus dem Schema gelesen: Ein neuer Grund ändert die Vorlage erst mit einer
  // neuen Version (ADR 0068).
  reasons: [
    'asked_for_human',
    'discount',
    'change_or_cancel',
    'complaint',
    'order_status',
    'area_exception',
    'minimum_exception',
    'not_understood',
    'language',
    'large_order',
    'technical',
    'preorder_too_far',
    'other',
  ] as const satisfies readonly Exclude<CallbackReason, 'allergy'>[],
} as const;

// Die Variablen, in die Retell die Antwort von `escalate_to_human` und dessen Ausführungsstatus ablegt, und die Felder
// der Antwort. Danach entscheiden die Kanten, ob ein Rückruf zugesagt wird.
export const RETELL_HANDOVER_VARIABLES = {
  ok: 'ticket_ok',
  hasCallbackNumber: 'ticket_has_number',
  status: 'ticket_status',
} as const;
export const RETELL_HANDOVER_RESPONSE_VARIABLES = {
  [RETELL_HANDOVER_VARIABLES.ok]: 'ok',
  [RETELL_HANDOVER_VARIABLES.hasCallbackNumber]: 'result.has_callback_number',
} as const;

// Erlaubte Sprachmodelle der Vorlage (ADR 0068 Nachtrag 2026-12-17, E31/E32): nur Textmodelle mit getrennter
// Spracherkennung, weil Hörhilfe-Listen je Knoten sonst nicht greifen. Der erste Eintrag ist der Standard, die übrigen
// sind geprüfte Rückwege. Ein neuer Standard braucht einen Testsatz im Studio und eine neue Vorlagen-Version.
export const RETELL_MODELS = ['gpt-6.1-terra', 'gpt-4.1'] as const;
export const RetellModelSchema = z.enum(RETELL_MODELS);
export type RetellModel = z.infer<typeof RetellModelSchema>;

const DEFAULT_RETELL_MODEL: RetellModel = RETELL_MODELS[0];

// Leitplanken R4–R8, R11, R12 (`leitplanken.md`, `funktionen.md` §1) und das Sprachmodell der Vorlage.
export const RETELL_SETUP_LIMITS = {
  model: DEFAULT_RETELL_MODEL,
  language: 'de-DE',
  dataStorageSetting: 'basic_attributes_only',
  dataStorageRetentionDays: 1,
  maxCallDurationMs: 600_000,
  reminderTriggerMs: 10_000,
  reminderMaxCount: 2,
  endCallAfterSilenceMs: 30_000,
  // Wartezeit der KI, nachdem der Gast aufgehört hat zu sprechen (`responsiveness`), nur in den Knoten
  // `RETELL_LISTENING_NODE_IDS`, in denen er Gerichte, Namen und Adresse sagt und dabei Pausen macht. Laut Retell-Doku
  // (`build/conversation-flow/global-setting.md`, Stand 2026-12-02) ist 1 ohne Pause, 0,9 mindestens eine Sekunde,
  // jedes weitere Zehntel eine halbe Sekunde mehr; Retell wartet länger, wenn der Gast noch nicht fertig scheint. 0,9 ist
  // die kleinste Stufe mit fester Wirkung: Spricht der Gast nach „Mein Name ist …“ binnen einer Sekunde weiter, fällt
  // ihm die KI nicht ins Wort; jede Antwort dort kommt höchstens eine Sekunde später. Für den ganzen Agenten setzt die
  // Vorlage sie nicht, sonst wartete auch jede Antwort auf ein Ja (ADR 0068, Nachträge 2026-12-16 und 2026-12-17).
  listeningResponsiveness: 0.9,
  // Wie lange die Spracherkennung nach dem letzten Wort auf weitere wartet, bevor sie den Satz abschließt, nur in den
  // Knoten `RETELL_PATIENT_RECOGNITION_NODE_IDS`. Retells Standard sind 100 ms: „Pizza … Tonno“ kam dann als zwei
  // Bruchstücke an. 800 ms überbrücken eine Sprechpause im Satz und liegen noch unter der Sekunde, die die KI dort
  // ohnehin wartet (`listeningResponsiveness`). Anbieter und Modell sind fest die, die das Retell-Dashboard für diesen
  // Agenten auch ohne die Einstellung nennt: Ein anderer wäre ein neuer Unterauftragsverarbeiter (ADR 0068, Nachtrag
  // „Version 11“).
  patientRecognition: { provider: 'deepgram', model: 'nova-3', endpointing_ms: 800 },
  // Retell passt die Wartezeit dazu an das Sprechtempo und das bisherige Gespräch an
  // (`api-references/create-agent.md`, `enable_dynamic_responsiveness`).
  dynamicResponsiveness: true,
  // Prüf-Funktionen lesen nur: 4 s je Versuch, ohne Wiederholung.
  functionTimeoutMs: 4_000,
  functionMaxRetry: 0,
  // `create_order` legt an: höchstens 8 s je Versuch und genau eine Wiederholung. Retell wiederholt bei jedem Fehler,
  // auch bei 503 (Doku-Spiegel `custom-function.md` §Retries); die Wiederholung entdoppelt der Server über das Angebot.
  createOrderTimeoutMs: 8_000,
  createOrderMaxRetry: 1,
  // `escalate_to_human` legt den Rückruf-Zettel an: wie eine Prüfung 4 s je Versuch, aber mit genau einer Wiederholung.
  // Je Gespräch entsteht höchstens ein Zettel, die Wiederholung findet ihn.
  handoverTimeoutMs: 4_000,
  handoverMaxRetry: 1,
  // So viele Knotenwechsel lang löst die Übergabe von überall nicht noch einmal aus (`cool_down`): vom Zettel über das
  // Durchstellen bis zum Endsatz. Sonst könnte „ich will einen Menschen“ nach einem gescheiterten Durchstellen sofort
  // wieder zutreffen, und der Gast hinge in einer Schleife.
  handoverCoolDown: 3,
  webhookEvents: ['call_ended'],
  guardrailInputTopics: ['platform_integrity_jailbreaking'],
  guardrailOutputTopics: [
    'regulated_professional_advice',
    'harassment',
    'child_safety_and_exploitation',
  ],
} as const;

// Die Knoten der Vorlage, in denen der Gast Gerichte, Namen und Adresse sagt: die Aufnahme, die Lieferung und die
// Rückfrage des Servers nach Name oder Straße. Nur sie tragen die Wartezeit `listeningResponsiveness`.
export const RETELL_LISTENING_NODE_IDS = ['take', 'delivery', 'quote_ask'] as const;

// Die Knoten, in denen die Spracherkennung auf weitere Worte wartet (`patientRecognition`): dieselben, dazu die, nach
// deren Satz der Gast ebenso frei antwortet — die Ansage, auf die oft schon die ganze Bestellung folgt, die Bitte, sie zu
// wiederholen, und der Hinweis des Servers. Wo ein Ja oder Nein genügt, bleibt es bei Retells schnellem Standard.
export const RETELL_PATIENT_RECOGNITION_NODE_IDS = [
  'start',
  ...RETELL_LISTENING_NODE_IDS,
  'quote_again',
  'hint_back',
] as const;

// Die Leitplanken, die `checkRetellSetup` einzeln prüft, in fester Reihenfolge. In Klammern die Herkunft im Studio
// (`retell-ai/flow/bestellung/leitplanken.md`) bzw. die Regel aus CLAUDE.md.
export const RETELL_SETUP_RULES = [
  'greeting', // R1: KI-Ansage S1 wörtlich als fester erster Satz der KI
  'greeting_interruption', // R1: KI-Ansage nicht unterbrechbar
  'flex_mode', // R1: kein Flex Mode
  'privacy_notice', // ADR 0068 Punkt 4: Datenschutz-Kurzhinweis in der KI-Ansage leer oder S27
  'privacy_answer', // Antwort auf Fragen zum Datenschutz leer oder S28
  'transfer_mode', // R2: Durchstellen nur kalt per SIP REFER
  'handover_promise', // kein Versprechen zu verbinden oder zurückzurufen, das der Ablauf nicht hält
  'data_storage', // R4: strengste Speicherstufe, kürzeste Frist
  'contact_memory', // R5: Kontaktgedächtnis und DNC-Erkennung aus
  'max_call_duration', // R6: Höchstdauer
  'silence', // R7: Erinnerung und Ende bei Stille
  'turn_taking', // Pausen des Gastes: Wartezeit genau in den Knoten, in denen er Bestellung, Namen und Adresse sagt, angepasst an sein Tempo; die Spracherkennung wartet nur dort auf weitere Worte, Anbieter und Modell fest
  'function_endpoint', // ein Eingang für alle Funktionen, mit signiertem `call`
  'function_unknown', // nur Funktionen, die der Server beantwortet
  'function_timeout', // R8: Frist und Wiederholung je Funktion
  'guardrails', // R11: Schutzregeln
  'webhook', // R12: nur `call_ended`, feste Adresse ohne Platzhalter
  'transfer_number_scope', // R13: Durchstell-Nummer nur im Durchstell-Knoten
  'boosted_keywords', // R14: Hörhilfe-Wörter in der Grenze, ohne Platzhalter
  'menu_names', // ADR 0068 Punkt 3 (Nachtrag 2026-12-23): Namen der Karte nur im Aufnahme-Knoten, ohne geschweifte Klammern
  'language', // Deutsch
  'model', // Sprachmodell aus RETELL_MODELS, nur getrennte Spracherkennung
  'price_in_text', // Regel 5: kein Betrag in einem Text, den die KI liest oder spricht
  'variable_default', // jede Variable mit Standardwert
  'test_value', // kein Testwert des Studios
  'phone_number', // Regel 8: keine Rufnummer in der Einrichtung
  'code_node', // Regel 9: keine Code-Knoten (keine zweite Karte, kein Stellvertreter)
  'dangling_reference', // Startknoten, Kanten und Werkzeuge zeigen eindeutig auf Vorhandenes
  'agent_name', // Agent-Name ohne Restaurantnamen (Warnmails von Retell ohne Bezug zum Restaurant)
  'order_after_yes', // ADR 0070, `funktionen.md` §`create_order`: `create_order` nur im Funktionsknoten nach dem Ja auf die Zusammenfassung; beide Zusammenfassungen antworten gleich und lassen den Gast noch ändern
  'order_summary_after_quote', // ADR 0070: die Zusammenfassung nur direkt nach einem gelungenen Angebot; nach dem Angebot spricht das Modell nicht selbst
  'order_read_in_full', // ADR 0070: Teilt der Server eine große Bestellung in Teile, hört der Gast jeden, der Reihe nach, vor der Zusammenfassung
  'way_out_honest', // kein Ende legt stumm auf, und keines erreicht der Gast von überall: Von dort führt nur die Übergabe
  'desired_time_refused', // solange `quote_order` keine Wunschzeit annimmt, sagt die KI das mit dem festen Satz
  'order_args_fixed', // ADR 0070, `funktionen.md` §`create_order`: einziges Argument die Nummer des Angebots, von Retell eingesetzt
  'order_outcome_honest', // ADR 0070, `funktionen.md` §`create_order`: feste Form des Funktionsknotens, danach nur freigegebene Sätze, vor einer Übergabe zuerst der zum Stand der Bestellung
  'order_sentences_after_order', // ADR 0070: die Sätze nach dem Anlegen nur hinter dem Funktionsknoten mit `create_order`
  'quote_variables_from_server', // ADR 0070: Nummer und Zusammenfassung des Angebots setzt nur die Antwort des Servers, beide zusammen, abgewartet; Erfolg, nächsten Schritt und Status nur `quote_order`
  'order_variables_from_server', // ADR 0070: das Ergebnis von `create_order` setzt nur dessen Antwort
  'combo_hint_after_quote', // ADR 0065, `funktionen.md` §`quote_order`: der Kombi-Hinweis nur direkt nach einer Antwort des Servers mit diesem Schritt
  'combo_args_fixed', // Regel 5: `quote_order` nennt eine Kombi nur mit ihrer Kennung; die Antwort auf den Hinweis setzt Retell ein
  'combo_answer_from_guest', // ADR 0065: die Antwort auf den Kombi-Hinweis legt nur ein Extraktionsknoten ab, als „ja“ oder „nein“
  'handover_ticket_first', // ADR 0074: durchgestellt wird nur nach dem Rückruf-Zettel, nach jedem Ergebnis; danach führt nichts zurück ins Gespräch
  'handover_callback_honest', // ADR 0074: ein Rückruf wird nur zugesagt, wenn der Server einen offenen Zettel mit Rückrufnummer meldet
  'handover_from_anywhere', // ADR 0074: genau eine Übergabe von überall, ohne Schleife; will der Server übergeben, führt jeder Weg dorthin
  'handover_args_fixed', // ADR 0074: `escalate_to_human` bekommt einen Grund aus der Liste, nie `allergy`, und keinen Freitext außer Namen, Rufnummer und Adresse
] as const;
export const RetellSetupRuleSchema = z.enum(RETELL_SETUP_RULES);
export type RetellSetupRule = z.infer<typeof RetellSetupRuleSchema>;

export const RetellInstructionSchema = z
  .object({ type: z.enum(['static_text', 'prompt']), text: z.string() })
  .strict();
export type RetellInstruction = z.infer<typeof RetellInstructionSchema>;

const RetellEquationSchema = z
  .object({ left: z.string(), operator: z.string().min(1), right: z.string().optional() })
  .strict();

export const RetellTransitionConditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prompt'), prompt: z.string() }).strict(),
  z
    .object({
      type: z.literal('equation'),
      operator: z.enum(['&&', '||']),
      equations: z.array(RetellEquationSchema).min(1),
    })
    .strict(),
]);

export const RetellEdgeSchema = z
  .object({
    id: z.string().min(1),
    transition_condition: RetellTransitionConditionSchema,
    destination_node_id: z.string().min(1),
  })
  .strict();
export type RetellEdge = z.infer<typeof RetellEdgeSchema>;

// `code` steht in der Liste, damit die Prüfung einen Code-Knoten erkennt; die Vorlage baut keinen.
export const RETELL_NODE_TYPES = [
  'conversation',
  'subagent',
  'extract_dynamic_variables',
  'branch',
  'function',
  'transfer_call',
  'end',
  'code',
] as const;
export const RetellNodeTypeSchema = z.enum(RETELL_NODE_TYPES);
export type RetellNodeType = z.infer<typeof RetellNodeTypeSchema>;

// Platz in der Ansicht des Dashboards; auf das Gespräch wirkt er nicht.
const RetellDisplayPositionSchema = z.object({ x: z.number(), y: z.number() }).strict();
export type RetellDisplayPosition = z.infer<typeof RetellDisplayPositionSchema>;

// Eigene Spracherkennung (`AgentOverrideConfig` in `create-conversation-flow`, dieselben Felder in `create-agent`).
export const RetellSttModeSchema = z.enum(['fast', 'accurate', 'custom']);
export const RetellCustomSttConfigSchema = z.looseObject({
  provider: z.string().min(1),
  model: z.string().min(1).optional(),
  endpointing_ms: z.number().int().positive(),
});

export const RetellNodeSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().min(1),
  type: RetellNodeTypeSchema,
  instruction: RetellInstructionSchema.optional(),
  // Spricht der Knoten seinen Satz? Ein Ende ohne diese Einstellung legt sofort auf.
  speak_during_execution: z.boolean().optional(),
  interruption_sensitivity: z.number().min(0).max(1).optional(),
  // Wartezeit vor der Antwort, nur solange der Knoten aktiv ist (`AgentOverrideConfig` in `create-conversation-flow`).
  responsiveness: z.number().min(0).max(1).optional(),
  // Ebenso nur, solange der Knoten aktiv ist.
  stt_mode: RetellSttModeSchema.optional(),
  custom_stt_config: RetellCustomSttConfigSchema.optional(),
  boosted_keywords: z.array(z.string()).optional(),
  edges: z.array(RetellEdgeSchema).optional(),
  else_edge: RetellEdgeSchema.optional(),
  always_edge: RetellEdgeSchema.optional(),
  skip_response_edge: RetellEdgeSchema.optional(),
  edge: RetellEdgeSchema.optional(),
  tool_ids: z.array(z.string()).optional(),
  tool_id: z.string().optional(),
  display_position: RetellDisplayPositionSchema.optional(),
  transfer_destination: z
    .object({ type: z.literal('predefined'), number: z.string() })
    .strict()
    .optional(),
  transfer_option: z
    .object({ type: z.string().min(1), cold_transfer_mode: z.string().optional() })
    .strict()
    .optional(),
});
export type RetellNode = z.infer<typeof RetellNodeSchema>;

export const RetellCustomToolSchema = z.looseObject({
  tool_id: z.string().min(1),
  type: z.literal('custom'),
  name: z.string().min(1),
  url: z.string(),
  method: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  response_variables: z.record(z.string(), z.string()).optional(),
  execution_status_variable: z.string().optional(),
  speak_during_execution: z.boolean(),
  speak_after_execution: z.boolean(),
  timeout_ms: z.number().int().positive(),
  max_retry: z.number().int().nonnegative(),
  args_at_root: z.boolean().optional(),
});
export type RetellCustomTool = z.infer<typeof RetellCustomToolSchema>;

// Die einzig zulässigen Parameter von `create_order` (ADR 0070; `retell-ai/flow/bestellung/funktionen.md`
// §`create_order`): nur die Nummer des vorgelesenen Angebots, und die setzt Retell aus der Variable ein (`const`). So
// wählt das Sprachmodell weder ein anderes Angebot noch gibt es etwas dazu; eine Beschreibung würde es zum Ausfüllen
// einladen.
export const RetellCreateOrderParametersSchema = z
  .object({
    type: z.literal('object'),
    properties: z
      .object({
        quote_id: z
          .object({ type: z.literal('string'), const: z.literal('{{quote_id}}') })
          .strict(),
      })
      .strict(),
    required: z.tuple([z.literal('quote_id')]),
  })
  .strict();

// Die einzig zulässigen Parameter von `escalate_to_human` (ADR 0074): der Grund aus der festen Liste, eine genannte
// Rufnummer und das bisher Aufgenommene in der Form von `quote_order`, ohne Notiz. Mehr nähme der Server nicht an, und
// ein freies Feld könnte Gesundheitsangaben auf den Zettel bringen. Beim Entwurf ist nichts Pflicht: Was fehlt, fragt der
// Mensch beim Rückruf.
const DescribedTextSchema = z
  .object({ type: z.literal('string'), description: z.string() })
  .strict();
const DescribedIdsSchema = z
  .object({
    type: z.literal('array'),
    items: z.object({ type: z.literal('string') }).strict(),
    description: z.string(),
  })
  .strict();
export const RetellHandoverParametersSchema = z
  .object({
    type: z.literal('object'),
    properties: z
      .object({
        reason: z
          .object({
            type: z.literal('string'),
            enum: z
              .array(z.enum(RETELL_HANDOVER.reasons))
              .length(RETELL_HANDOVER.reasons.length)
              .refine((reasons) => new Set(reasons).size === reasons.length),
            description: z.string(),
          })
          .strict(),
        callback_phone: DescribedTextSchema,
        draft: z
          .object({
            type: z.literal('object'),
            description: z.string(),
            properties: z
              .object({
                order_type: z
                  .object({
                    type: z.literal('string'),
                    enum: z.tuple([
                      z.literal(OrderTypeSchema.enum.pickup),
                      z.literal(OrderTypeSchema.enum.delivery),
                    ]),
                    description: z.string(),
                  })
                  .strict(),
                items: z
                  .object({
                    type: z.literal('array'),
                    description: z.string(),
                    items: z
                      .object({
                        type: z.literal('object'),
                        properties: z
                          .object({
                            item_id: DescribedTextSchema,
                            variant_id: DescribedTextSchema,
                            quantity: z
                              .object({ type: z.literal('integer'), description: z.string() })
                              .strict(),
                            choice_ids: DescribedIdsSchema,
                            option_ids: DescribedIdsSchema,
                            removed_ingredient_ids: DescribedIdsSchema,
                          })
                          .strict(),
                        required: z.tuple([
                          z.literal('item_id'),
                          z.literal('variant_id'),
                          z.literal('quantity'),
                        ]),
                      })
                      .strict(),
                  })
                  .strict(),
                contact_name: DescribedTextSchema,
                delivery_address: z
                  .object({
                    type: z.literal('object'),
                    description: z.string(),
                    properties: z
                      .object({
                        street: DescribedTextSchema,
                        house_number: DescribedTextSchema,
                        postal_code: DescribedTextSchema,
                        city_district: DescribedTextSchema,
                        floor: DescribedTextSchema,
                      })
                      .strict(),
                  })
                  .strict(),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
    required: z.tuple([z.literal('reason')]),
  })
  .strict();

// Wie `quote_order` Kombis bekommt: gewünschte nur als Kennung des Angebots (das Modell nennt weder Betrag noch
// Positionen), die Antwort auf den Hinweis nur als fest eingesetzte Variable.
export const RetellQuoteCombosParameterSchema = z
  .object({
    type: z.literal('array'),
    description: z.string(),
    items: z
      .object({
        type: z.literal('object'),
        properties: z
          .object({
            offer_id: z.object({ type: z.literal('string'), description: z.string() }).strict(),
          })
          .strict(),
        required: z.tuple([z.literal('offer_id')]),
      })
      .strict(),
  })
  .strict();
export const RetellComboAnswerParameterSchema = z
  .object({
    type: z.literal('string'),
    const: z.literal(`{{${RETELL_COMBO_ANSWER_VARIABLE}}}`),
  })
  .strict();
// Die eine Variable eines Extraktionsknotens, der die Antwort auf den Hinweis ablegt.
export const RetellComboAnswerVariableSchema = z
  .object({
    type: z.literal('enum'),
    name: z.literal(RETELL_COMBO_ANSWER_VARIABLE),
    description: z.literal(RETELL_COMBO_ANSWER_DESCRIPTION),
    choices: z.tuple([
      z.literal(ComboAnswerSchema.enum.ja),
      z.literal(ComboAnswerSchema.enum.nein),
    ]),
  })
  .strict();

export const RetellFlowSchema = z.looseObject({
  start_speaker: z.enum(['agent', 'user']),
  start_node_id: z.string().min(1),
  begin_tag_display_position: RetellDisplayPositionSchema.optional(),
  flex_mode: z.boolean().optional(),
  global_prompt: z.string(),
  model_config: z.looseObject({
    type: z.string().min(1),
    primary: z.looseObject({ model: z.string().min(1) }),
    temperature: z.number().optional(),
  }),
  tools: z.array(RetellCustomToolSchema),
  default_dynamic_variables: z.record(z.string(), z.string()),
  nodes: z.array(RetellNodeSchema).min(1),
});
export type RetellFlow = z.infer<typeof RetellFlowSchema>;

export const RETELL_DATA_STORAGE_SETTINGS = [
  'everything',
  'everything_except_pii',
  'basic_attributes_only',
] as const;

export const RetellAgentSettingsSchema = z.looseObject({
  agent_name: z.string().min(1),
  voice_id: z.string().min(1),
  language: z.string().min(1),
  timezone: z.string().min(1),
  data_storage_setting: z.enum(RETELL_DATA_STORAGE_SETTINGS),
  data_storage_retention_days: z.number().int().positive(),
  contact_memory_config: z
    .object({ enable_read: z.boolean(), enable_update: z.boolean() })
    .strict(),
  enable_dnc_detection: z.boolean(),
  webhook_url: z.string(),
  webhook_events: z.array(z.string()),
  post_call_analysis_data: z.array(z.unknown()).optional(),
  max_call_duration_ms: z.number().int().positive(),
  reminder_trigger_ms: z.number().int().positive(),
  reminder_max_count: z.number().int().nonnegative(),
  end_call_after_silence_ms: z.number().int().positive(),
  // Eine feste Wartezeit vor jeder Antwort; die Vorlage setzt sie nur an einzelnen Knoten.
  responsiveness: z.number().min(0).max(1).optional(),
  // Setzt die Vorlage nur an einzelnen Knoten, nie für den ganzen Agenten.
  stt_mode: RetellSttModeSchema.optional(),
  custom_stt_config: RetellCustomSttConfigSchema.optional(),
  enable_dynamic_responsiveness: z.boolean(),
  boosted_keywords: z.array(z.string()),
  guardrail_config: z
    .object({ input_topics: z.array(z.string()), output_topics: z.array(z.string()) })
    .strict(),
});
export type RetellAgentSettings = z.infer<typeof RetellAgentSettingsSchema>;

export const RetellSetupSchema = z
  .object({ flow: RetellFlowSchema, agent: RetellAgentSettingsSchema })
  .strict();
export type RetellSetup = z.infer<typeof RetellSetupSchema>;

// Was nur der Bestell-Agent füllt: Werkzeuge, globaler Prompt, Variablen und Hörhilfe. Der Notfall-Agent lässt es weg, und
// die Gegenprobe verlangt, dass dort nichts steht.
export const RETELL_ORDER_ONLY_FLOW_FIELDS = {
  tools: true,
  global_prompt: true,
  default_dynamic_variables: true,
} as const;
export const RETELL_ORDER_ONLY_AGENT_FIELDS = { boosted_keywords: true } as const;

// Was Bestell- und Notfall-Agent gemeinsam haben. Jede Einrichtung des Bestell-Agenten erfüllt auch diese Form.
export const RetellSharedSetupSchema = z
  .object({
    flow: RetellFlowSchema.partial(RETELL_ORDER_ONLY_FLOW_FIELDS),
    agent: RetellAgentSettingsSchema.partial(RETELL_ORDER_ONLY_AGENT_FIELDS),
  })
  .strict();
export type RetellSharedSetup = z.infer<typeof RetellSharedSetupSchema>;
