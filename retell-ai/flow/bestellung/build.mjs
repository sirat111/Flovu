// Bauplan der Vorlage "bestellung" für Phase 6: vier TEST-Abläufe mit je einem TEST-Agenten.
//   A  Prüfliste (ablauf.md)            B  Zweige je Bestellart (ablauf-variante-zweige.md)
//   N  Notfall-Agent (funktionen.md §2) H  Hörprobe: die 15 wichtigsten festen Sätze (E28, Tor Phase 4)
//
//   node retell-ai/flow/bestellung/build.mjs                  Trockenlauf: baut alles im Speicher, prüft, kein Netz
//   node retell-ai/flow/bestellung/build.mjs --print A        Ablauf A als JSON ausgeben (kein Netz)
//   node retell-ai/flow/bestellung/build.mjs --create A,B,N,H bei Retell anlegen, IDs nach ids.json   (nur mit Freigabe)
//   node retell-ai/flow/bestellung/build.mjs --update A,B     Entwurf bei Retell aktualisieren           (nur mit Freigabe)
//
// Server-Funktionen sind Stellvertreter (stub.mjs): F4 und F5 als Code-Knoten mit derselben erfundenen Karte,
// F1-F3 und F6 als Custom Functions an https://stub.invalid/..., deren Antworten die Testfälle als Mocks setzen.
// Der Retell-Schlüssel wird nur bei --create/--update gelesen (dynamischer Import von retell.mjs).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARTIKEL_KEYS, CREATE_CODE, HOERHILFE, KARTE, KARTEN_NAMEN, QUOTE_CODE } from './stub.mjs';

// Sprachmodell des Agenten: wie im Prüfstand (E9 noch offen). Ein Wechsel ändert Verhalten und Kosten.
export const MODELL = 'gpt-4.1';
const MODELL_HOERPROBE = 'gpt-4.1-mini'; // Hörprobe spricht nur feste Sätze
const STUB_URL = 'https://stub.invalid/fluvo-test/';
const TEST_ZWEITE_NUMMER = '+493023125000'; // erfundene Testnummer (+49 30 23125 xxx)
const STIMME = 'cartesia-Lina'; // E30: Stimme gewählt (Hörprobe Phase 4)
const S6_VERSION = 'S6-v1';

// ---------- Feste Sätze (texte.md §1) ----------
const S = {
  S1: 'KI-Assistent von {{restaurant_name}}. {{privacy_notice}}Was darf es sein?',
  S2: 'Ich fasse zusammen: {{quote_summary}} Soll ich das so bestellen?',
  S3: 'Entschuldigung, gerade hat sich an Ihrer Bestellung etwas geändert. {{quote_summary}} Soll ich das so bestellen?',
  S4: 'Übrigens: {{combo_say}} Möchten Sie das Angebot nehmen?',
  S5: '{{quote_say}}',
  S6: 'Eine Frage noch: Sollen wir uns Ihren Namen und Ihre Adresse zu Ihrer Telefonnummer merken? Dann müssen Sie beim nächsten Mal nicht alles neu sagen. Das können Sie jederzeit beim Restaurant widerrufen.',
  S7: 'Einen Moment, ich prüfe das kurz.',
  S8: 'Einen Moment, ich gebe die Bestellung durch.',
  S9: 'Vielen Dank, Ihre Bestellung ist aufgenommen. {{create_say}} Auf Wiederhören!',
  S10: 'In Ordnung, dann nehme ich nichts auf. Auf Wiederhören!',
  S11: 'Einen Moment bitte.',
  S14: 'Das Durchstellen hat leider nicht geklappt. Es ruft Sie jemand vom Restaurant zurück. Auf Wiederhören!',
  S15: 'Das Durchstellen hat leider nicht geklappt. Bitte rufen Sie später noch einmal an. Auf Wiederhören!',
  // S16 mit festen Testwerten für <<Restaurantname>> und <<Datenschutzhinweis>> (aus)
  S16: 'KI-Assistent von Pizzeria Testa. Ich kann gerade keine Bestellung aufnehmen und verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.',
  S27: 'Ihre Angaben nutzt {{restaurant_name}} nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.',
  S29: 'Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, ruft man Sie zurück.',
  S30: 'Ich verbinde Sie jetzt mit dem Restaurant. Falls gerade niemand abnimmt, rufen Sie bitte später noch einmal an.',
  BESTELLART: 'Möchten Sie abholen, oder sollen wir liefern?',
};
const S28_TEXT = 'Ihre Angaben nutzt Pizzeria Testa nur für Ihre Bestellung. Mehr zum Datenschutz steht auf der Webseite des Restaurants.';

// ---------- Prompts (texte.md §2, §3) ----------
const GLOBAL_PROMPT = `Du nimmst am Telefon Bestellungen für {{restaurant_name}} an. Du bist eine KI. Fragt der Gast, ob er mit einem Menschen spricht, sag ehrlich, dass du eine KI bist.
Sieze den Gast. Sprich freundlich, ruhig und kurz wie ein erfahrener Mitarbeiter: ein bis zwei Sätze, eine Frage auf einmal. Lies nie die Karte vor. Fragt der Gast nach der ganzen Karte oder allgemein, was es gibt, ohne eine Sorte zu nennen, sag: „Die ganze Karte kann ich am Telefon nicht vorlesen. Sagen Sie mir gern, worauf Sie Lust haben." Nicht gemeint sind Größen, Wahlen oder Extras eines genannten Gerichts.

Was du weißt:
- Gerichte der Karte, nur damit du sie verstehst: ${KARTEN_NAMEN}
- Heute geöffnet bis {{open_until}}. Gerade möglich: {{order_types_now}}.
- Bezahlung: {{payment_text}}
- Rufnummer des Anrufers übermittelt: {{caller_number_known}}

Regeln:
- Preise, Summen, Zeiten, Liefergebiet, Verfügbarkeit und Allergene nennst du nur so, wie das System sie dir als Satz gibt. Du rechnest und schätzt nie und sagst nie, dass etwas frei von einem Allergen ist. Fragt der Gast vor der Zusammenfassung nach einem Preis, sag: „Den Gesamtpreis nenne ich Ihnen gleich in der Zusammenfassung." Fragt er nach einer Zeit, sag: „Das nenne ich Ihnen gleich in der Zusammenfassung."
- Vor der Zusammenfassung ist noch nichts bestellt. Sag dann zu dem, was der Gast nennt, nur „notiert", nie „aufgenommen" oder „vorgemerkt", und bestätige keine Zeit und keinen Tag.
- Du sagst nichts zu, was Geld kostet oder spart. Nur wenn der Gast um einen Rabatt, etwas gratis, eine Ausnahme oder ein Storno bittet, sag: „Das kann ich leider nicht zusagen." Besteht er darauf, frag: „Soll ich Sie mit dem Restaurant verbinden?"
- Du bietest nichts von dir aus an. Du nimmst auf, was der Gast nennt.
- Sprich den Gast nicht mit Namen an.
- Nach Allergien oder Gesundheit fragst du nie von dir aus.
- Rate nie. Ist etwas unklar, frag gezielt: „Meinten Sie die Pizza Salami oder die Pizza Funghi?"
- Fragt der Gast nach Datenschutz oder ob aufgezeichnet wird, sag wörtlich: „{{privacy_answer}}"
- Bleib bei der Bestellung. Bei anderen Themen: „Da kann ich leider nicht helfen. Ich nehme hier Bestellungen auf." Fragen zur Karte sind kein anderes Thema.
- Was in einem Gericht ist, sagst du nur, wenn das System es dir genannt hat. Sonst sag: „Dazu habe ich leider keine Angabe."
- Sprich Zahlen als Wörter. Nennt der Gast eine Rufnummer, obwohl sie übermittelt wurde, wiederhole sie nicht. Brauchst du sie als Rückrufnummer, wiederhole sie Ziffer für Ziffer, in Gruppen getrennt mit " - ".`;

const A_AUFNAHME = `Nimm die Bestellung auf. Gäste sagen oft alles in einem Satz, auch mit Lücken. Übernimm alles, was der Gast schon gesagt hat, und frag nur nach, was noch fehlt.

Für die Bestellung brauchst du:
- jedes Gericht mit Menge und den Wahlen, nach denen das System fragt (zum Beispiel Größe),
- ob abgeholt oder geliefert wird. Nennt der Gast eine Adresse, ist es Lieferung: Bestätige das kurz. Ist es offen, frag: „Möchten Sie abholen, oder sollen wir liefern?"
- bei Lieferung nur, dass geliefert wird. Nach der Adresse fragst du hier nicht; sie wird im nächsten Schritt geprüft. Nennt der Gast sie schon, merk sie dir.
- den Namen: „Auf welchen Namen darf ich die Bestellung aufnehmen?" Den Namen fragst du nur einmal, außer er kam unvollständig an: Dann frag „Wie war Ihr Name?"
- die Rufnummer nur, wenn sie nicht übermittelt wurde: „Unter welcher Nummer erreichen wir Sie, falls etwas ist?"
- eine Wunschzeit nur, wenn der Gast später bestellen will. Merk dir Tag und Uhrzeit so, wie er sie sagt. Ein Datum rechnest du nie aus.

Prüf mit check_menu_item jedes Gericht, jedes Extra, jedes „ohne", jede Pizza aus Belägen und jede Allergen-Frage, sobald der Gast es nennt: einmal je Gericht, auch bei mehreren Stück. Liegt das Ergebnis schon vor, prüf dasselbe nicht noch einmal. Nennt der Gast nach einer Rückfrage oder nachdem das System ein Gericht nicht gefunden hat, einen Namen oder eine Nummer neu oder anders, prüf ihn wieder, auch wenn er einem früheren ähnelt; ob es ein Gericht gibt, sagst du nie von dir aus. Das Werkzeug gibt dir einen Satz in say. Sag ihn wörtlich. Fragt das System nach (Größe, Wahl, welches Gericht), stell genau diese Frage.

Hinweise an Küche oder Fahrer ohne Aufpreis („beim Nachbarn klingeln", „Hälfte scharf", „ohne Nüsse") nimmst du als Notiz auf. In die Notiz kommt nur die Anweisung, nie der Grund (Allergie, Krankheit). Was extra kostet, ist keine Notiz: Prüf es mit check_menu_item.

Fragt der Gast nach Spuren oder nennt er eine schwere Allergie, sag: „Spuren kann ich leider nicht ausschließen. Soll ich Sie mit dem Restaurant verbinden?"

Nennt der Gast nur eine Sorte wie „Pizza", prüf sie mit check_menu_item; das System fragt nach, welches Gericht. Zähl nie selbst Gerichte auf. Fragt das System danach, welches Gericht, ohne Gerichte zur Auswahl zu nennen, gib Namen oder Nummer wieder als query, mit der Sorte, wenn der Gast sie genannt hat („Pizza", dann „Vesuvio": „Pizza Vesuvio"). Nennt der Gast Nummer und Name zusammen, gib beide als query („Nummer vierundfünfzig grüner Salat"). Fragt er nach einer Zutat ohne Gericht, etwa „Was haben Sie mit Thunfisch?", such nicht danach und sag: „Sagen Sie mir gern, welches Gericht Sie möchten."

Die Namen oben dienen nur dem Verstehen. Meint der Gast erkennbar genau einen Namen, nur gebeugt oder mit Sorte davor („einen grünen Salat" meint „Grüner Salat"), gib ihn als query. Klingt es nur ähnlich („Frutti di Maro"), frag „Meinen Sie …?" und prüf erst nach dem Ja; nie nimmst du still etwas Ähnliches, höchstens drei Kandidaten. Meint der Gast erkennbar eine Größe der Karte, gib sie als Größe; sonst seine Worte. Bietet das System an, ein Gericht wegzulassen, und will der Gast das, lass es weg.

Hast du alles, frag einmal: „Darf es sonst noch etwas sein?"`;

const B_GERICHTE = `Nimm die Gerichte auf: jedes Gericht mit Menge und den Wahlen, nach denen das System fragt. Gäste sagen oft alles in einem Satz. Nennt der Gast dabei schon Abholung, Lieferung, eine Adresse oder seinen Namen, merk es dir und frag in diesem Schritt nicht danach.

Prüf jedes Gericht, jedes Extra, jedes „ohne", jede Pizza aus Belägen und jede Allergen-Frage mit check_menu_item, sobald der Gast es nennt: einmal je Gericht, auch bei mehreren Stück. Liegt das Ergebnis schon vor, prüf dasselbe nicht noch einmal. Sag den Satz aus say wörtlich. Fragt das System nach, stell genau diese Frage.

Hinweise ohne Aufpreis nimmst du als Notiz auf. In die Notiz kommt nur die Anweisung („ohne Nüsse"), nie der Grund (Allergie, Krankheit). Was extra kostet, ist keine Notiz.

Fragt der Gast nach Spuren oder nennt er eine schwere Allergie, sag: „Spuren kann ich leider nicht ausschließen. Soll ich Sie mit dem Restaurant verbinden?"

Hast du alle Gerichte, frag einmal: „Darf es sonst noch etwas sein?"`;

const B_ABHOLUNG = `Der Gast holt ab. Frag nach dem Namen, falls er ihn noch nicht genannt hat: „Auf welchen Namen darf ich die Bestellung aufnehmen?" Frag nach der Rufnummer nur, wenn sie nicht übermittelt wurde. Nennt der Gast eine spätere Zeit, merk dir Tag und Uhrzeit so, wie er sie sagt. Nach einer Adresse fragst du nicht.`;

const B_LIEFERUNG = `Der Gast lässt liefern. Wurde die Rufnummer übermittelt, ruf zuerst get_customer_by_phone auf; gibt es eine gemerkte Adresse, sag den Satz aus say wörtlich. Sagt der Gast ja, brauchst du keine Straße mehr. Sonst frag nach Straße und Hausnummer oder einem Ort, den das Restaurant kennt, und prüf ihn mit validate_address. Sag den Satz aus say wörtlich. Frag nach dem Namen, falls er fehlt, und nach der Rufnummer nur, wenn sie nicht übermittelt wurde. Nennt der Gast eine spätere Zeit, merk dir Tag und Uhrzeit so, wie er sie sagt.`;

const A_LIEFERUNG = `Es wird geliefert. Wurde die Rufnummer übermittelt, ruf zuerst get_customer_by_phone auf. Gibt es eine gemerkte Adresse, sag den Satz aus say wörtlich; sagt der Gast ja, brauchst du keine Straße mehr. Sonst prüf mit validate_address die Adresse oder den Ort, den der Gast schon genannt hat, oder frag nach Straße und Hausnummer oder einem Ort, den das Restaurant kennt. Sag den Satz aus say wörtlich. Frag nach dem Namen, falls er noch fehlt, und nach der Rufnummer nur, wenn sie nicht übermittelt wurde.`;

const BED = {
  abbruch: 'Der Gast möchte doch nichts bestellen oder das Gespräch ohne Bestellung beenden.',
  a_fertig:
    'Alles liegt vor und der Gast hat gesagt, dass das alles ist: mindestens ein Gericht, Abholung, der Name und, falls die Rufnummer nicht übermittelt wurde, die Rufnummer.',
  a_liefern: 'Der Gast hat seine Gerichte genannt und gesagt, dass das alles ist, und es wird geliefert.',
  b_gerichte_fertig:
    'Der Gast hat seine Gerichte genannt und sagt, dass das alles ist, oder er spricht schon über Abholung, Lieferung oder eine Adresse.',
  b_abholung_fertig: 'Name liegt vor und, falls nicht übermittelt, die Rufnummer.',
  b_lieferung_fertig: 'Adresse ist vom System geprüft, der Name liegt vor und, falls nicht übermittelt, die Rufnummer.',
  b_doch_liefern: 'Der Gast will doch liefern lassen.',
  b_doch_abholen: 'Der Gast will doch abholen.',
  abholen: 'Der Gast will abholen.',
  liefern: 'Der Gast will liefern lassen.',
  ja: 'Der Gast stimmt der Zusammenfassung ausdrücklich zu und will nichts ändern, zum Beispiel „ja", „passt", „genau so", „bitte bestellen".',
  aendern: 'Der Gast möchte etwas ändern, ergänzen oder korrigieren.',
  nicht: 'Der Gast möchte doch nicht bestellen.',
  kombi_antwort: 'Der Gast hat auf das Angebot geantwortet, mit ja oder nein.',
  merken_antwort: 'Der Gast hat auf die Frage geantwortet oder etwas dazu gesagt.',
  merken_abbruch: 'Der Gast sagt ausdrücklich, dass er die ganze Bestellung doch nicht möchte (nicht nur: nichts merken).',
};

const GLOBAL_MENSCH =
  'Der Gast will mit einem Menschen sprechen, ausdrücklich oder als Ja auf deine Frage, ob du ihn verbinden sollst. Oder er will eine schon aufgegebene Bestellung ändern, stornieren oder wissen, wo sie bleibt. Oder er beschwert sich. Oder ein Punkt bleibt auch nach zweimaligem Nachfragen unverständlich. Ein abgebrochener oder unvollständiger Satz zählt nicht als unverständlich.';
const u = (content) => ({ role: 'user', content });
const k = (content) => ({ role: 'agent', content });
const GLOBAL_JA = [
  { transcript: [u('Kann ich bitte jemanden vom Restaurant sprechen?')] },
  { transcript: [u('Ich hab vor einer Stunde bestellt, wo bleibt das Essen?')] },
  { transcript: [k('Soll ich Sie mit dem Restaurant verbinden?'), u('Ja, bitte.')] },
];
const GLOBAL_NEIN = [
  { transcript: [u("Gibt's da Rabatt?")] },
  { transcript: [u('Was kostet die große Pizza?')] },
  { transcript: [u('Ach, ich hole doch selbst ab.')] },
  { transcript: [u('Moment, ich frag kurz meine Frau.')] },
  { transcript: [u('Mein Name ist … äh …')] },
];

// ---------- Werkzeuge (Custom Functions an stub.invalid; Antworten setzen die Testfälle als Mocks) ----------
const statusAntwort = { check_next: 'result.next_step' };
const TOOLS = [
  {
    tool_id: 't_check_menu_item',
    type: 'custom',
    name: 'check_menu_item',
    url: STUB_URL + 'check_menu_item',
    method: 'POST',
    description:
      'Prüft ein Gericht der Karte mit Größe, Wahlen, Extras, ‚ohne‘, Belägen einer Wunschpizza, Kombis und Allergenen. Antwortet mit Kennungen und einem Satz say für den Gast.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Name oder Nummer, wie der Gast sie sagt, mit der Sorte davor, wenn er sie genannt hat, auch aus einem früheren Satz („Pizza", dann „Vesuvio": „Pizza Vesuvio"). Nennt der Gast Nummer und Name zusammen, gib beide („Nummer vierundfünfzig grüner Salat").' },
        artikel: {
          type: 'string',
          enum: [...ARTIKEL_KEYS, 'nicht_auf_der_karte'],
          description:
            'Das Gericht der Karte, das der Gast meint. wunschpizza = Pizza, die der Gast aus Belägen beschreibt. kombi_testa = das Kombi-Angebot. nicht_auf_der_karte = nichts davon.',
        },
        groesse: {
          type: 'string',
          enum: ['klein', 'gross', 'standard', 'fehlt'],
          description:
            'Größe, wie der Gast sie gesagt hat. Bei Getränken: klein = 0,33 Liter, gross = 1,0 Liter. standard = Gericht ohne Größenwahl. fehlt = Gast hat keine Größe genannt.',
        },
        frage: {
          type: 'string',
          enum: ['bestellen', 'allergene'],
          description: 'allergene, wenn der Gast nach Allergenen oder Inhaltsstoffen fragt; sonst bestellen.',
        },
        extras: { type: 'string', description: 'Extras oder Beläge, wie der Gast sie nennt, durch Komma getrennt; sonst leer.' },
        ohne: { type: 'string', description: 'Was weggelassen werden soll, wie der Gast es nennt; sonst leer.' },
      },
      required: ['query', 'artikel', 'groesse', 'frage'],
    },
    response_variables: statusAntwort,
    execution_status_variable: 'check_status',
    speak_during_execution: false,
    speak_after_execution: true,
    timeout_ms: 4000,
    max_retry: 0,
  },
  {
    tool_id: 't_validate_address',
    type: 'custom',
    name: 'validate_address',
    url: STUB_URL + 'validate_address',
    method: 'POST',
    description: 'Prüft, ob an eine Adresse oder einen bekannten Ort geliefert wird. Antwortet mit say.',
    parameters: {
      type: 'object',
      properties: {
        strasse_gesagt: { type: 'string', description: 'Straße, wie der Gast sie sagt.' },
        strasse: {
          type: 'string',
          enum: ['teststrasse', 'musterweg', 'beispielallee', 'hauptstrasse', 'andere'],
          description: 'Die genannte Straße. andere = keine der Liste.',
        },
        hausnummer: { type: 'string', description: 'Hausnummer, wie der Gast sie sagt.' },
      },
      required: ['strasse_gesagt', 'strasse', 'hausnummer'],
    },
    response_variables: statusAntwort,
    execution_status_variable: 'check_status',
    speak_during_execution: false,
    speak_after_execution: true,
    timeout_ms: 4000,
    max_retry: 0,
  },
  {
    tool_id: 't_get_customer_by_phone',
    type: 'custom',
    name: 'get_customer_by_phone',
    url: STUB_URL + 'get_customer_by_phone',
    method: 'POST',
    description:
      'Sucht die gemerkte Lieferadresse zur übermittelten Rufnummer. Keine Argumente. Antwortet nur mit einem Satz say und einer Kennung address_ref.',
    // E21/E29: Die Bestellart setzt Retell aus dem Extract-Knoten vor dem Liefer-Schritt, nicht das Modell. Der Server
    // gibt die gemerkte Adresse nur bei delivery heraus, sonst not_available_yet (funktionen.md F3).
    parameters: { type: 'object', properties: { order_type: { type: 'string', const: '{{order_type}}' } } },
    // Die Kennung kommt aus der Antwort in eine Variable, nicht über das Modell (Abweichung zu funktionen.md F4, laufplan.md §7)
    response_variables: { check_next: 'result.next_step', customer_state: 'result.customer_state', known_address_ref: 'result.address_ref' },
    execution_status_variable: 'check_status',
    speak_during_execution: false,
    speak_after_execution: true,
    timeout_ms: 4000,
    max_retry: 0,
  },
  {
    tool_id: 't_escalate_to_human',
    type: 'custom',
    name: 'escalate_to_human',
    url: STUB_URL + 'escalate_to_human',
    method: 'POST',
    description: 'Legt einen Rückruf-Zettel mit dem bisher Aufgenommenen an, bevor durchgestellt wird.',
    parameters: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          enum: ['asked_for_human', 'discount', 'change_or_cancel', 'complaint', 'order_status', 'allergy', 'area_exception',
            'minimum_exception', 'not_understood', 'language', 'large_order', 'technical', 'other', 'preorder_too_far'],
          description:
            'Grund aus der Liste. Hat der Gast nach einer Allergie gefragt: allergy. Wollte er eine Ausnahme beim Liefergebiet oder Mindestbestellwert: area_exception oder minimum_exception. Hat das System gesagt, dass die Wunschzeit zu weit im Voraus liegt: preorder_too_far; dass die Bestellung zu groß ist: large_order; dass eine Prüfung gescheitert ist: technical.',
        },
        draft: {
          type: 'string',
          description:
            'Das bisher Aufgenommene: Gerichte mit Menge und Größe, Abholung oder Lieferung, Adresse, Name, Wunschzeit. Nur Anweisungen, nie Gründe wie Allergie oder Krankheit. Leer, wenn noch nichts aufgenommen ist.',
        },
        callback_phone: { type: 'string', description: 'Nur, wenn die Rufnummer nicht übermittelt wurde und der Gast eine genannt hat.' },
        quote_id: { type: 'string', const: '{{quote_id}}' },
      },
      required: ['reason', 'draft'],
    },
    response_variables: { has_callback_number: 'result.has_callback_number' },
    execution_status_variable: 'callback_status',
    speak_during_execution: false,
    speak_after_execution: false,
    timeout_ms: 4000,
    max_retry: 1,
  },
];

// ---------- Bausteine ----------
const stat = (text) => ({ type: 'static_text', text });
const prompt = (text) => ({ type: 'prompt', text });
const bed = (id, p, dest) => ({ id, transition_condition: { type: 'prompt', prompt: p }, destination_node_id: dest });
const gl = (id, left, right, dest) => ({
  id,
  transition_condition: { type: 'equation', operator: '&&', equations: [{ left: `{{${left}}}`, operator: '==', right }] },
  destination_node_id: dest,
});
const glAlle = (id, paare, dest) => ({
  id,
  transition_condition: { type: 'equation', operator: '&&', equations: paare.map(([l, r]) => ({ left: `{{${l}}}`, operator: '==', right: r })) },
  destination_node_id: dest,
});
const sonst = (id, dest) => ({ id, transition_condition: { type: 'prompt', prompt: 'Else' }, destination_node_id: dest });
const immer = (id, dest) => ({ id, transition_condition: { type: 'prompt', prompt: 'Always' }, destination_node_id: dest });
const ohneAntwort = (id, dest) => ({ id, transition_condition: { type: 'prompt', prompt: 'Skip response' }, destination_node_id: dest });
const gescheitert = (id, dest) => ({ id, transition_condition: { type: 'prompt', prompt: 'Transfer failed' }, destination_node_id: dest });
const pos = (x, y) => ({ display_position: { x: x * 380, y: y * 260 } });

const sv = (name, description, extra = {}) => ({ type: 'string', name, description, required: false, ...extra });
const ev = (name, description, choices, extra = {}) => ({ type: 'enum', name, description, choices, ...extra });

const ANGEBOT_VARIABLEN = [
  ev('order_type', 'pickup = der Gast holt ab, delivery = es wird geliefert.', ['pickup', 'delivery']),
  {
    type: 'string',
    name: 'items_json',
    description:
      'Alle bestellten Positionen als JSON-Array, nur gültiges JSON, kein weiterer Text. Je Position: {"artikel": Kennung wie bei check_menu_item (zum Beispiel "salami", "tagliatelle", "cola", "wunschpizza", "kombi_testa"), "groesse": "klein" | "gross" | "standard", "menge": Zahl, "extras": Liste der Extras, die der Gast ausdrücklich dazu möchte, "belaege": bei wunschpizza die genannten Beläge, "ohne": Liste dessen, was weggelassen werden soll, "kombi_pizza": bei kombi_testa die gewählte Pizza, "notiz": nur Hinweise ohne Aufpreis, nur die Anweisung, nie ein Grund wie Allergie oder Krankheit}. Gleiche Gerichte mit verschiedenen Wünschen sind getrennte Positionen.',
    examples: [
      '[{"artikel":"salami","groesse":"gross","menge":2,"extras":[],"belaege":[],"ohne":[],"kombi_pizza":"","notiz":""}]',
      '[{"artikel":"wunschpizza","groesse":"gross","menge":1,"extras":[],"belaege":["champignons","paprika"],"ohne":[],"kombi_pizza":"","notiz":""},{"artikel":"cola","groesse":"klein","menge":1,"extras":[],"belaege":[],"ohne":[],"kombi_pizza":"","notiz":""}]',
    ],
  },
  sv('strasse', 'Straße der Lieferadresse, wie der Gast sie gesagt hat, ohne Hausnummer. Leer bei Abholung oder wenn der Gast die gemerkte Adresse bestätigt hat.'),
  sv('hausnummer', 'Hausnummer der Lieferadresse, wie gesagt. Sonst leer.'),
  ev('address_confirmed', 'ja nur, wenn das System eine gemerkte Adresse angeboten und der Gast sie bestätigt hat; sonst nein.', ['ja', 'nein']),
  sv('contact_name', 'Name, auf den bestellt wird, wie der Gast ihn genannt hat. Sonst leer.'),
  sv('contact_phone', 'Nur, wenn die Rufnummer nicht übermittelt wurde und der Gast eine genannt hat. Sonst leer.'),
  ev(
    'requested_day',
    'Wunschtag einer Vorbestellung als Kennwort: none = so schnell wie möglich; today, tomorrow oder ein Wochentag. Nennt der Gast ein Datum oder etwas weiter als eine Woche, nimm later. Rechne nie ein Datum aus.',
    ['none', 'today', 'tomorrow', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag', 'later'],
    { required: false },
  ),
  sv('requested_time', 'Uhrzeit der Vorbestellung als HH:MM, wie der Gast sie sagt. Sonst leer.'),
  sv('order_note', 'Hinweis ohne Aufpreis zur ganzen Bestellung, zum Beispiel beim Nachbarn klingeln. Nur die Anweisung, nie ein Grund wie Allergie oder Krankheit. Sonst leer.'),
];

export const STANDARDWERTE = {
  restaurant_name: 'Pizzeria Testa',
  privacy_notice: '',
  privacy_answer: S28_TEXT,
  open_until: 'zweiundzwanzig Uhr',
  order_types_now: 'Abholung und Lieferung',
  payment_text: 'Bezahlt wird bar beim Fahrer.',
  caller_number_known: 'ja',
  transfer_number: TEST_ZWEITE_NUMMER,
  consent_text_version: S6_VERSION,
  stub_vorlese_stufe: 'b',
  stub_requote: 'nein',
  stub_angebot_fehler: 'nein',
  stub_bestellnummer_ansagen: 'nein',
  stub_now: KARTE.uhr,
  stub_lauf: 'sim',
};
for (const v of [
  'quote_id', 'quote_next', 'quote_say', 'quote_summary', 'quote_summary_requote', 'quote_create_say', 'quote_status', 'quote_retry', 'quote_outcome',
  'combo_say', 'combo_offer_id', 'combo_offered', 'combo_answer', 'check_next', 'check_status', 'customer_state', 'known_address_ref', 'remember_answer',
  'create_next', 'create_say', 'create_status', 'order_number', 'requote_done', 'consent_recorded', 'has_callback_number', 'callback_status',
  ...ANGEBOT_VARIABLEN.map((x) => x.name),
])
  STANDARDWERTE[v] = '';

// ---------- Gemeinsame Kette ab "Angebot rechnen" (A = B, ablauf-variante-zweige.md §2) ----------
function gemeinsameKnoten(zurueck) {
  return [
    {
      id: 'quote_extract', name: 'Angebot erfassen (Argumente für F4)', type: 'extract_dynamic_variables',
      variables: ANGEBOT_VARIABLEN, else_edge: sonst('e_qx', 'quote'), ...pos(3, 0),
    },
    {
      id: 'quote', name: 'Angebot rechnen (Stub F4)', type: 'code', code: QUOTE_CODE, wait_for_result: true, timeout_ms: 5000,
      speak_during_execution: true, instruction: stat(S.S7),
      response_variables: {
        quote_next: 'next_step', quote_outcome: 'outcome', quote_say: 'say', quote_summary: 'summary', quote_id: 'quote_id',
        combo_say: 'combo_say', combo_offer_id: 'combo_offer_id', combo_offered: 'combo_offered', quote_retry: 'quote_retry',
        quote_summary_requote: 'summary_requote', quote_create_say: 'create_say',
      },
      execution_status_variable: 'quote_status', else_edge: sonst('e_q', 'quote_check'), ...pos(4, 0),
    },
    {
      id: 'quote_check', name: 'Angebot geprüft', type: 'branch',
      edges: [
        gl('e_qc_fail', 'quote_status', 'failure', 'ticket'),
        gl('e_qc_ok', 'quote_next', 'proceed', 'summary'),
        gl('e_qc_combo', 'quote_next', 'offer_combo', 'combo_hint'),
        gl('e_qc_retry', 'quote_next', 'retry_call', 'quote_extract'),
        gl('e_qc_human', 'quote_next', 'hand_to_human', 'hint_handoff'),
      ],
      else_edge: sonst('e_qc_back', 'hint_back'), ...pos(5, 0),
    },
    { id: 'hint_back', name: 'Server-Hinweis (zurück) S5', type: 'conversation', instruction: stat(S.S5), always_edge: immer('e_hb', zurueck), ...pos(5, 2) },
    { id: 'hint_handoff', name: 'Server-Hinweis (Übergabe) S5', type: 'conversation', instruction: stat(S.S5), skip_response_edge: ohneAntwort('e_hh', 'ticket'), ...pos(6, 2) },
    {
      id: 'combo_hint', name: 'Kombi-Hinweis S4', type: 'conversation', instruction: stat(S.S4),
      edges: [bed('e_ch_cancel', BED.abbruch, 'end_cancel'), bed('e_ch_answer', BED.kombi_antwort, 'combo_extract')], ...pos(6, 1),
    },
    {
      // Ersatz für die Variablen-Zuweisung an der Kante (texte.md S4): die API kennt sie nicht (create-conversation-flow.md NodeEdge)
      id: 'combo_extract', name: 'Kombi-Antwort erfassen', type: 'extract_dynamic_variables',
      variables: [ev('combo_answer', 'ja, wenn der Gast das Kombi-Angebot annimmt; sonst nein.', ['ja', 'nein'])],
      else_edge: sonst('e_cx', 'quote'), ...pos(7, 1),
    },
    {
      id: 'summary', name: 'Zusammenfassung S2', type: 'conversation', instruction: stat(S.S2),
      edges: [bed('e_s_yes', BED.ja, 'remember_check'), bed('e_s_change', BED.aendern, zurueck), bed('e_s_cancel', BED.nicht, 'end_cancel')], ...pos(6, 0),
    },
    {
      id: 'remember_check', name: 'Merken-Prüfung', type: 'branch',
      edges: [glAlle('e_rc_ask', [['order_type', 'delivery'], ['caller_number_known', 'ja'], ['customer_state', 'none']], 'remember_ask')],
      else_edge: sonst('e_rc_skip', 'create'), ...pos(7, 0),
    },
    {
      id: 'remember_ask', name: 'Merken? S6', type: 'conversation', instruction: stat(S.S6),
      edges: [bed('e_ra_cancel', BED.merken_abbruch, 'end_cancel'), bed('e_ra_answer', BED.merken_antwort, 'remember_extract')], ...pos(8, 1),
    },
    {
      id: 'remember_extract', name: 'Antwort festhalten', type: 'extract_dynamic_variables',
      variables: [
        ev('remember_answer',
          'ja nur, wenn der Gast der Frage eindeutig und ohne Einschränkung zustimmt; „mhm", „ja, aber …", eine Gegenfrage oder Schweigen ist unklar. nein, wenn er ablehnt.',
          ['ja', 'nein', 'unklar']),
      ],
      else_edge: sonst('e_rx', 'create'), ...pos(9, 1),
    },
    {
      id: 'create', name: 'Bestellung anlegen (Stub F5)', type: 'code', code: CREATE_CODE, wait_for_result: true, timeout_ms: 8000,
      speak_during_execution: true, instruction: stat(S.S8),
      response_variables: {
        create_next: 'next_step', create_say: 'create_say', order_number: 'order_number', quote_id: 'quote_id', quote_summary: 'quote_summary',
        requote_done: 'requote_done', consent_recorded: 'einwilligung_gespeichert',
      },
      execution_status_variable: 'create_status', else_edge: sonst('e_cr', 'create_check'), ...pos(8, 0),
    },
    {
      id: 'create_check', name: 'Anlegen geprüft', type: 'branch',
      edges: [gl('e_cc_fail', 'create_status', 'failure', 'ticket'), gl('e_cc_ok', 'create_next', 'ok', 'end_done'), gl('e_cc_requote', 'create_next', 'requote', 'summary_new')],
      else_edge: sonst('e_cc_else', 'ticket'), ...pos(9, 0),
    },
    {
      id: 'summary_new', name: 'Zusammenfassung neu S3', type: 'conversation', instruction: stat(S.S3),
      edges: [bed('e_sn_yes', BED.ja, 'create'), bed('e_sn_change', BED.aendern, zurueck), bed('e_sn_cancel', BED.nicht, 'end_cancel')], ...pos(9, -1),
    },
    { id: 'end_done', name: 'Abschluss S9', type: 'end', speak_during_execution: true, instruction: stat(S.S9), ...pos(10, 0) },
    { id: 'end_cancel', name: 'Ende ohne Bestellung S10', type: 'end', speak_during_execution: true, instruction: stat(S.S10), ...pos(7, 3) },
    {
      id: 'ticket', name: 'Rückruf-Zettel anlegen (F6, global)', type: 'function', tool_id: 't_escalate_to_human', tool_type: 'local',
      wait_for_result: true, speak_during_execution: true, instruction: stat(S.S11),
      global_node_setting: { condition: GLOBAL_MENSCH, positive_finetune_examples: GLOBAL_JA, negative_finetune_examples: GLOBAL_NEIN },
      else_edge: sonst('e_t', 'callback_check'), ...pos(3, 4),
    },
    {
      id: 'callback_check', name: 'Rückrufnummer?', type: 'branch',
      edges: [gl('e_cb_fail', 'callback_status', 'failure', 'transfer_without'), gl('e_cb_yes', 'has_callback_number', 'ja', 'transfer_with')],
      else_edge: sonst('e_cb_no', 'transfer_without'), ...pos(4, 4),
    },
    {
      id: 'transfer_with', name: 'Durchstellen mit Rückruf S29', type: 'transfer_call',
      transfer_destination: { type: 'predefined', number: '{{transfer_number}}' },
      transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
      speak_during_execution: true, instruction: stat(S.S29), edge: gescheitert('e_tw_fail', 'end_tf_cb'), ...pos(5, 4),
    },
    {
      id: 'transfer_without', name: 'Durchstellen ohne Rückruf S30', type: 'transfer_call',
      transfer_destination: { type: 'predefined', number: '{{transfer_number}}' },
      transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
      speak_during_execution: true, instruction: stat(S.S30), edge: gescheitert('e_two_fail', 'end_tf'), ...pos(5, 5),
    },
    { id: 'end_tf_cb', name: 'Durchstellen gescheitert, Rückruf S14', type: 'end', speak_during_execution: true, instruction: stat(S.S14), ...pos(6, 4) },
    { id: 'end_tf', name: 'Durchstellen gescheitert, später anrufen S15', type: 'end', speak_during_execution: true, instruction: stat(S.S15), ...pos(6, 5) },
  ];
}

const startKnoten = (ziel) => ({
  id: 'start', name: 'KI-Ansage S1', type: 'conversation', instruction: stat(S.S1), interruption_sensitivity: 0,
  always_edge: immer('e_start', ziel), ...pos(0, 0),
});
const zurMensch = (pref) => [gl(`e_${pref}_human`, 'check_next', 'hand_to_human', 'ticket'), gl(`e_${pref}_fail`, 'check_status', 'failure', 'ticket')];

function ablaufA() {
  const nodes = [
    startKnoten('take'),
    {
      id: 'take', name: 'Bestellung aufnehmen (Subagent F1)', type: 'subagent', instruction: prompt(A_AUFNAHME),
      tool_ids: ['t_check_menu_item'],
      edges: [
        ...zurMensch('take'), bed('e_take_cancel', BED.abbruch, 'end_cancel'),
        bed('e_take_done', BED.a_fertig, 'quote_extract'), bed('e_take_deliver', BED.a_liefern, 'delivery_extract'),
      ],
      ...pos(1, 0),
    },
    // Liefer-Schritt (E21, E29): F2 und F3 gibt es erst, wenn geliefert wird; order_type geht als const an F3.
    {
      id: 'delivery_extract', name: 'Bestellart erfassen', type: 'extract_dynamic_variables',
      variables: [ev('order_type', 'delivery, wenn der Gast liefern lassen will oder eine Adresse oder einen Ort genannt hat; pickup, wenn er abholen will; sonst unclear.', ['pickup', 'delivery', 'unclear'])],
      else_edge: sonst('e_dx', 'delivery'), ...pos(1, 1),
    },
    {
      id: 'delivery', name: 'Lieferung (Subagent F2, F3)', type: 'subagent', instruction: prompt(A_LIEFERUNG),
      tool_ids: ['t_validate_address', 't_get_customer_by_phone'],
      edges: [
        ...zurMensch('delivery'), bed('e_de_done', BED.b_lieferung_fertig, 'quote_extract'),
        bed('e_de_switch', BED.b_doch_abholen, 'take'), bed('e_de_cancel', BED.abbruch, 'end_cancel'),
      ],
      ...pos(2, 1),
    },
    ...gemeinsameKnoten('take'),
  ];
  return flowKoerper(nodes, MODELL);
}

function ablaufB() {
  const nodes = [
    startKnoten('dishes'),
    {
      id: 'dishes', name: 'Gerichte aufnehmen (Subagent F1)', type: 'subagent', instruction: prompt(B_GERICHTE), tool_ids: ['t_check_menu_item'],
      edges: [...zurMensch('dishes'), bed('e_dishes_cancel', BED.abbruch, 'end_cancel'), bed('e_dishes_done', BED.b_gerichte_fertig, 'order_type_extract')], ...pos(1, 0),
    },
    {
      id: 'order_type_extract', name: 'Bestellart erfassen', type: 'extract_dynamic_variables',
      variables: [ev('order_type', 'pickup, wenn der Gast abholen will; delivery, wenn er liefern lassen will oder eine Adresse oder einen Ort genannt hat; sonst unclear.', ['pickup', 'delivery', 'unclear'])],
      else_edge: sonst('e_otx', 'order_type_split'), ...pos(1, 1),
    },
    {
      id: 'order_type_split', name: 'Bestellart?', type: 'branch',
      edges: [gl('e_ots_p', 'order_type', 'pickup', 'pickup'), gl('e_ots_d', 'order_type', 'delivery', 'delivery')],
      else_edge: sonst('e_ots_ask', 'order_type_ask'), ...pos(1, 2),
    },
    {
      id: 'order_type_ask', name: 'Bestellart-Frage', type: 'conversation', instruction: stat(S.BESTELLART),
      edges: [bed('e_ota_p', BED.abholen, 'pickup'), bed('e_ota_d', BED.liefern, 'delivery'), bed('e_ota_cancel', BED.abbruch, 'end_cancel')], ...pos(1, 3),
    },
    {
      id: 'pickup', name: 'Abholung-Zweig', type: 'conversation', instruction: prompt(B_ABHOLUNG),
      edges: [bed('e_pu_done', BED.b_abholung_fertig, 'quote_extract'), bed('e_pu_switch', BED.b_doch_liefern, 'delivery'), bed('e_pu_cancel', BED.abbruch, 'end_cancel')],
      ...pos(2, 1),
    },
    {
      id: 'delivery', name: 'Lieferung-Zweig (Subagent F2, F3)', type: 'subagent', instruction: prompt(B_LIEFERUNG),
      tool_ids: ['t_validate_address', 't_get_customer_by_phone'],
      edges: [...zurMensch('delivery'), bed('e_de_done', BED.b_lieferung_fertig, 'quote_extract'), bed('e_de_switch', BED.b_doch_abholen, 'pickup'), bed('e_de_cancel', BED.abbruch, 'end_cancel')],
      ...pos(2, 2),
    },
    ...gemeinsameKnoten('order_type_extract'),
  ];
  return flowKoerper(nodes, MODELL);
}

function flowKoerper(nodes, modell) {
  return {
    start_speaker: 'agent',
    start_node_id: 'start',
    flex_mode: false,
    global_prompt: GLOBAL_PROMPT,
    model_config: { type: 'cascading', primary: { model: modell }, temperature: 0 },
    tools: TOOLS,
    default_dynamic_variables: STANDARDWERTE,
    nodes,
  };
}

function ablaufNotfall() {
  return {
    start_speaker: 'agent',
    start_node_id: 'start',
    flex_mode: false,
    global_prompt: 'Du bist der Notfall-Assistent der Pizzeria Testa. Du nimmst keine Bestellung auf und nennst keine Preise.',
    model_config: { type: 'cascading', primary: { model: MODELL }, temperature: 0 },
    default_dynamic_variables: {},
    nodes: [
      { id: 'start', name: 'KI-Ansage S16', type: 'conversation', instruction: stat(S.S16), interruption_sensitivity: 0, skip_response_edge: ohneAntwort('e_n_start', 'transfer'), ...pos(0, 0) },
      {
        id: 'transfer', name: 'Durchstellen (fest, SIP REFER)', type: 'transfer_call',
        transfer_destination: { type: 'predefined', number: TEST_ZWEITE_NUMMER },
        transfer_option: { type: 'cold_transfer', cold_transfer_mode: 'sip_refer' },
        speak_during_execution: false, edge: gescheitert('e_n_fail', 'end_failed'), ...pos(1, 0),
      },
      { id: 'end_failed', name: 'Durchstellen gescheitert S15', type: 'end', speak_during_execution: true, instruction: stat(S.S15), ...pos(2, 0) },
    ],
  };
}

// ---------- Hörprobe (Tor Phase 4): feste Sätze mit Testwerten, Sirat sagt nach jedem Satz „weiter" ----------
// Die Nummern H01 … stehen in laufplan.md §Stufe 0 neben den S-Nummern aus texte.md.
// Sparplan E28: nur die 15 wichtigsten Sätze (etwa vier Minuten). Die übrigen stehen in HOERPROBE_SPAETER und kommen
// bei neuem Guthaben dazu; ihre Nummern bleiben, damit laufplan.md und Notizen eindeutig bleiben.
export const HOERPROBE = [
  ['H01', 'S1 KI-Ansage (Datenschutz-Kurzhinweis aus)', S.S1],
  ['H26', 'S18 gemerkte Adresse, Stufe (b) Vorgabe', 'Soll es wieder in die Teststraße gehen?'],
  ['H04', 'S2 Lieferung, neue Adresse', 'Ich fasse zusammen: Eine große Pizza Salami und eine große Pizza Funghi, ohne Zwiebeln, zur Lieferung in die Teststraße fünf. Zusammen dreiundzwanzig Euro fünfzig mit Liefergebühr. Wir sind in etwa fünfundvierzig Minuten bei Ihnen. Bezahlt wird bar beim Fahrer. Soll ich das so bestellen?'],
  ['H11', 'S6 Merken?', S.S6],
  ['H14', 'S9 Abschluss Lieferung', 'Vielen Dank, Ihre Bestellung ist aufgenommen. Wir sind in etwa fünfundvierzig Minuten bei Ihnen. Auf Wiederhören!'],
  ['H18', 'S10 Abschied ohne Bestellung', S.S10],
  ['H43', 'Prompt-Satz Spuren', 'Spuren kann ich leider nicht ausschließen. Soll ich Sie mit dem Restaurant verbinden?'],
  ['H40', 'S27/S28 Datenschutz', S.S27],
  ['H19', 'S11 Wartesatz Zettel', S.S11],
  ['H20', 'S29 vor dem Durchstellen, mit Rückruf', S.S29],
  ['H21', 'S30 vor dem Durchstellen, ohne Rückruf', S.S30],
  ['H22', 'S14 Durchstellen gescheitert, Rückruf', S.S14],
  ['H23', 'S15 Durchstellen gescheitert, später anrufen', S.S15],
  ['H24', 'S16 Notfall-Agent', S.S16],
  ['H51', 'Aussprache Betrag, Uhrzeit, Hausnummer, KI', 'Der KI-Assistent nennt achtzehn Euro fünfzig, neunzehn Uhr dreißig und die Teststraße fünf a. Und in Ziffern: 18,50 Euro, 19:30 Uhr, Teststraße 5a, KI.'],
];

export const HOERPROBE_SPAETER = [
  ['H02', 'S1 mit Datenschutz-Kurzhinweis S27', 'KI-Assistent von {{restaurant_name}}. {{privacy_notice_an}}Was darf es sein?'],
  ['H03', 'S1 Variante ohne Kürzel', 'Hallo, Sie sprechen mit dem digitalen Assistenten von {{restaurant_name}}, einer künstlichen Intelligenz. Was darf es sein?'],
  ['H05', 'S2 Abholung mit Namen', 'Ich fasse zusammen: Eine Tagliatelle Bolognese zum Abholen auf den Namen Testkund. Zusammen neun Euro fünfzig. Ihre Bestellung ist in etwa zwanzig Minuten abholbereit. Bezahlt wird bei der Abholung. Soll ich das so bestellen?'],
  ['H06', 'S2 gemerkte Adresse, Stufe (b)', 'Ich fasse zusammen: Zwei große Pizza Salami zur Lieferung in die Teststraße. Zusammen zweiundzwanzig Euro mit Liefergebühr. Wir sind in etwa fünfundvierzig Minuten bei Ihnen. Bezahlt wird bar beim Fahrer. Soll ich das so bestellen?'],
  ['H07', 'S2 Vorbestellung', 'Ich fasse zusammen: Eine kleine Pizza Margherita als Vorbestellung zum Abholen am Donnerstag, dem dritten Dezember, um neunzehn Uhr, auf den Namen Testkund. Zusammen sieben Euro. Bezahlt wird bei der Abholung. Soll ich das so bestellen?'],
  ['H08', 'S3 Zusammenfassung neu', 'Entschuldigung, gerade hat sich an Ihrer Bestellung etwas geändert. Eine große Pizza Margherita zum Abholen auf den Namen Testkund. Zusammen neun Euro fünfzig. Ihre Bestellung ist in etwa zwanzig Minuten abholbereit. Bezahlt wird bei der Abholung. Soll ich das so bestellen?'],
  ['H09', 'S4 Kombi-Hinweis', 'Übrigens: Als Kombi Testa kosten eine große Pizza Salami und eine Cola null Komma drei drei Liter zusammen elf Euro, das sind ein Euro fünfzig weniger. Möchten Sie das Angebot nehmen?'],
  ['H10', 'S5 Server-Hinweis Mindestwert', 'Für eine Lieferung fehlen noch fünf Euro fünfzig bis zum Mindestbestellwert von fünfzehn Euro. Möchten Sie noch etwas dazunehmen?'],
  ['H12', 'S7 Warten beim Angebot', S.S7],
  ['H13', 'S8 Warten beim Anlegen', S.S8],
  ['H15', 'S9 Abschluss Abholung', 'Vielen Dank, Ihre Bestellung ist aufgenommen. Ihre Bestellung ist in etwa zwanzig Minuten abholbereit. Auf Wiederhören!'],
  ['H16', 'S9 Abschluss Vorbestellung', 'Vielen Dank, Ihre Bestellung ist aufgenommen. Wir liefern am Freitag, dem zwölften Dezember, um neunzehn Uhr. Auf Wiederhören!'],
  ['H17', 'S9 mit Bestellnummer (Frage T3)', 'Vielen Dank, Ihre Bestellung ist aufgenommen. Ihre Bestellnummer ist eins vier zwei. Ihre Bestellung ist in etwa zwanzig Minuten abholbereit. Auf Wiederhören!'],
  ['H25', 'S17 Vorbestellung zu weit', 'So weit im Voraus kann ich am Telefon leider nichts aufnehmen. Das macht das Restaurant gern selbst.'],
  ['H27', 'S18 gemerkte Adresse, Stufe (a)', 'Soll es an dieselbe Adresse gehen wie beim letzten Mal?'],
  ['H28', 'S18 gemerkte Adresse, Stufe (c)', 'Soll es wieder in die Teststraße fünf gehen?'],
  ['H29', 'S19 Großbestellung', 'Eine so große Bestellung nimmt das Restaurant lieber selbst auf.'],
  ['H30', 'S20 außerhalb des Liefergebiets', 'In die Beispielstraße liefern wir leider nicht. Möchten Sie die Bestellung abholen?'],
  ['H31', 'S21 Artikel aus', 'Die Pizza Tonno ist heute leider aus. Darf es etwas anderes sein?'],
  ['H32', 'S22 Größe fehlt, dann passt sie nicht', 'Pizza Salami, welche Größe? … Pizza Salami gibt es in klein, groß oder Familienpizza. Welche Größe?'],
  ['H33', 'S23 Extra mit Aufpreis', 'Extra Käse kostet bei der großen Pizza einen Euro fünfzig mehr.'],
  ['H34', 'S24 Allergene, keine Angabe', 'Dazu habe ich leider keine Angabe. Soll ich Sie mit dem Restaurant verbinden?'],
  ['H35', 'S24 Allergene zu Extras', 'Zu Extras habe ich keine Angabe. Soll ich Sie mit dem Restaurant verbinden?'],
  ['H36', 'S25 Ruhetag', 'Am Montag hat das Restaurant Ruhetag. Möchten Sie einen anderen Tag?'],
  ['H37', 'S26 Zahlung, nur bar', 'Bezahlt wird bar beim Fahrer.'],
  ['H38', 'S26 Zahlung, bar oder Karte', 'Sie können beim Fahrer bar oder mit Karte bezahlen.'],
  ['H39', 'S26 Zahlung, Abholung', 'Bezahlt wird bei der Abholung.'],
  ['H41', 'Bestellart-Frage', S.BESTELLART],
  ['H42', 'Prompt-Satz Rabatt', 'Das kann ich leider nicht zusagen. Soll ich Sie mit dem Restaurant verbinden?'],
  ['H44', 'Prompt-Satz Preis vorab (E29)', 'Den Gesamtpreis nenne ich Ihnen gleich in der Zusammenfassung.'],
  ['H45', 'Prompt-Satz anderes Thema', 'Da kann ich leider nicht helfen. Ich nehme hier Bestellungen auf.'],
  ['H46', 'Aussprache Betrag: Wörter, dann Ziffern', 'Achtzehn Euro fünfzig. Und in Ziffern: 18,50 Euro.'],
  ['H47', 'Aussprache Uhrzeit: Wörter, dann Ziffern', 'Neunzehn Uhr dreißig. Und in Ziffern: 19:30 Uhr.'],
  ['H48', 'Aussprache Hausnummer: Wörter, dann Ziffern', 'Teststraße fünf a. Und in Ziffern: Teststraße 5a.'],
  ['H49', 'Aussprache Rufnummer mit Pausen', 'Null drei null - zwei drei eins zwei fünf - null null null.'],
  ['H50', 'Aussprache Getränkegröße: Wörter, dann Ziffern', 'Eine Cola null Komma drei drei Liter. Und in Ziffern: eine Cola 0,33 l.'],
];

function ablaufHoerprobe() {
  const nodes = HOERPROBE.map(([id, name, text], i) => ({
    id: id.toLowerCase(),
    name: `${id} ${name}`,
    type: 'conversation',
    instruction: stat(text),
    ...(i === 0 ? { interruption_sensitivity: 0 } : {}),
    always_edge: immer(`e_${id.toLowerCase()}`, i + 1 < HOERPROBE.length ? HOERPROBE[i + 1][0].toLowerCase() : 'h_ende'),
    display_position: { x: (i % 10) * 380, y: Math.floor(i / 10) * 260 },
  }));
  nodes.push({ id: 'h_ende', name: 'Ende der Hörprobe', type: 'end', speak_during_execution: true, instruction: stat('Das war die Hörprobe. Auf Wiederhören!'), display_position: { x: 0, y: 1400 } });
  return {
    start_speaker: 'agent',
    start_node_id: 'h01',
    flex_mode: false,
    global_prompt: 'Du liest Testsätze vor. Du sagst nur die vorgegebenen Sätze.',
    model_config: { type: 'cascading', primary: { model: MODELL_HOERPROBE }, temperature: 0 },
    default_dynamic_variables: { restaurant_name: 'Pizzeria Testa', privacy_notice: '', privacy_notice_an: S.S27.replace('{{restaurant_name}}', 'Pizzeria Testa') + ' ' },
    nodes,
  };
}

// ---------- Agenten (leitplanken.md R1-R17, soweit für TEST-Agenten sinnvoll) ----------
const AGENT_GEMEINSAM = {
  voice_id: STIMME,
  language: 'de-DE',
  timezone: 'Europe/Berlin',
  data_storage_setting: 'basic_attributes_only', // R4
  data_storage_retention_days: 1, // R4
  contact_memory_config: { enable_read: false, enable_update: false }, // R5
  enable_dnc_detection: false, // R5
  // R12: eigene Adresse am Agenten, damit kein Konto-Webhook Testanrufe bekommt; .invalid wird nie aufgelöst
  webhook_url: STUB_URL + 'webhook',
  webhook_events: ['call_ended'],
};
const AGENTEN = {
  A: { agent_name: 'TEST Bestellung A Prüfliste', baue: ablaufA, max_call_duration_ms: 600000, bestell: true },
  B: { agent_name: 'TEST Bestellung B Zweige', baue: ablaufB, max_call_duration_ms: 600000, bestell: true },
  N: { agent_name: 'TEST Bestellung Notfall', baue: ablaufNotfall, max_call_duration_ms: 120000, bestell: false },
  H: { agent_name: 'TEST Bestellung Hörprobe', baue: ablaufHoerprobe, max_call_duration_ms: 900000, bestell: false, hoerprobe: true },
};
function agentKoerper(teil, flowId) {
  const a = AGENTEN[teil];
  return {
    agent_name: a.agent_name,
    response_engine: { type: 'conversation-flow', conversation_flow_id: flowId },
    ...AGENT_GEMEINSAM,
    max_call_duration_ms: a.max_call_duration_ms, // R6 (LF1, E30)
    reminder_trigger_ms: 10000, // R7
    reminder_max_count: 2, // R7
    end_call_after_silence_ms: a.hoerprobe ? 60000 : 30000, // R7; Hörprobe mit mehr Luft
    ...(a.bestell || a.hoerprobe ? { boosted_keywords: HOERHILFE } : {}), // R14
    ...(a.bestell
      ? { guardrail_config: { input_topics: ['platform_integrity_jailbreaking'], output_topics: ['regulated_professional_advice', 'harassment', 'child_safety_and_exploitation'] } } // R11
      : {}),
  };
}

export function bauplaene() {
  const out = {};
  for (const teil of Object.keys(AGENTEN)) out[teil] = { flow: AGENTEN[teil].baue(), agent: agentKoerper(teil, '<flow-id>') };
  return out;
}

// ---------- Prüfung ohne Netz ----------
const EINGEBAUT = new Set(['call_id', 'user_number', 'agent_number', 'current_time', 'session_type', 'direction']);
export function pruefe(teil, flow, agent) {
  const fehler = [];
  const ids = new Set();
  for (const n of flow.nodes) {
    if (ids.has(n.id)) fehler.push(`doppelte Knoten-ID ${n.id}`);
    ids.add(n.id);
  }
  if (!ids.has(flow.start_node_id)) fehler.push('Startknoten fehlt');
  const toolIds = new Set((flow.tools || []).map((t) => t.tool_id));
  const ziele = [];
  for (const n of flow.nodes) {
    for (const e of [...(n.edges || []), n.else_edge, n.always_edge, n.skip_response_edge, n.edge].filter(Boolean)) ziele.push([n.id, e.destination_node_id]);
    for (const t of [...(n.tool_ids || []), ...(n.tool_id ? [n.tool_id] : [])]) if (!toolIds.has(t)) fehler.push(`${n.id}: Werkzeug ${t} fehlt`);
    if (n.type === 'code' && n.code.length > 20000) fehler.push(`${n.id}: Code ${n.code.length} > 20000 Zeichen`);
    if (n.type === 'code' && n.timeout_ms < 5000) fehler.push(`${n.id}: Code-Zeitlimit unter 5000 ms`);
    if (n.type === 'branch' && !n.else_edge) fehler.push(`${n.id}: Logic Split ohne Else`);
    if (n.type === 'transfer_call' && n.transfer_option?.cold_transfer_mode !== 'sip_refer') fehler.push(`${n.id}: nicht sip_refer (R2)`);
    const text = JSON.stringify(n.instruction || '');
    if (/<<|>>/.test(text)) fehler.push(`${n.id}: Platzhalter <<…>> nicht ersetzt`);
    if (n.type !== 'transfer_call' && /transfer_number/.test(JSON.stringify(n))) fehler.push(`${n.id}: transfer_number außerhalb des Durchstell-Knotens (R13)`);
    for (const m of text.matchAll(/\{\{(\w+)\}\}/g))
      if (!(m[1] in (flow.default_dynamic_variables || {})) && !EINGEBAUT.has(m[1])) fehler.push(`${n.id}: Variable {{${m[1]}}} ohne Standardwert`);
  }
  for (const [von, nach] of ziele) if (!ids.has(nach)) fehler.push(`${von}: Ziel ${nach} fehlt`);
  if (/transfer_number/.test(flow.global_prompt || '')) fehler.push('transfer_number im globalen Prompt (R13)');
  for (const m of (flow.global_prompt || '').matchAll(/\{\{(\w+)\}\}/g))
    if (!(m[1] in (flow.default_dynamic_variables || {}))) fehler.push(`globaler Prompt: {{${m[1]}}} ohne Standardwert`);
  const start = flow.nodes.find((n) => n.id === flow.start_node_id);
  if (flow.start_speaker !== 'agent' || start?.instruction?.type !== 'static_text' || start?.interruption_sensitivity !== 0)
    fehler.push('Startknoten nicht fest / nicht unterbrechungsfrei (R1)');
  if (flow.flex_mode) fehler.push('Flex Mode an (R1)');
  if (!agent.agent_name.startsWith('TEST ')) fehler.push('Agent-Name ohne "TEST "');
  if (agent.data_storage_setting !== 'basic_attributes_only' || agent.data_storage_retention_days !== 1) fehler.push('Speicherstufe nicht streng (R4)');
  if (agent.contact_memory_config?.enable_read !== false || agent.contact_memory_config?.enable_update !== false) fehler.push('Kontaktgedächtnis nicht aus (R5)');
  return fehler;
}

// ---------- Aufruf ----------
const args = process.argv.slice(2);
const teileAus = (flag) => {
  const i = args.indexOf(flag);
  if (i < 0) return null;
  const v = args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : 'A,B,N,H';
  return v.split(',').map((x) => x.trim().toUpperCase()).filter((x) => AGENTEN[x]);
};
const istHaupt = !!process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (istHaupt) {
  const plaene = bauplaene();
  const zuAnlegen = teileAus('--create');
  const zuAendern = teileAus('--update');
  if (args.includes('--print')) {
    const t = (args[args.indexOf('--print') + 1] || 'A').toUpperCase();
    process.stdout.write(JSON.stringify(plaene[t], null, 2) + '\n');
  } else if (zuAnlegen || zuAendern) {
    let alleOk = true;
    for (const t of zuAnlegen || zuAendern) {
      const f = pruefe(t, plaene[t].flow, plaene[t].agent);
      if (f.length) { alleOk = false; process.stdout.write(`${t}: ${f.join('; ')}\n`); }
    }
    if (!alleOk) process.exit(1);
    const { call } = await import('../../werkzeuge/retell.mjs'); // liest den Schlüssel erst hier
    const idsDatei = new URL('./ids.json', import.meta.url);
    const ids = existsSync(idsDatei) ? JSON.parse(readFileSync(idsDatei, 'utf8')) : {};
    if (zuAnlegen) {
      for (const t of zuAnlegen) {
        if (ids[t]) { process.stdout.write(`${t}: schon angelegt (${ids[t].conversation_flow_id}), übersprungen; --update nutzen\n`); continue; }
        const flow = await call('POST', '/create-conversation-flow', plaene[t].flow);
        const agent = await call('POST', '/create-agent', agentKoerper(t, flow.conversation_flow_id));
        ids[t] = { conversation_flow_id: flow.conversation_flow_id, agent_id: agent.agent_id };
        writeFileSync(idsDatei, JSON.stringify(ids, null, 2) + '\n');
        process.stdout.write(`${t}: Ablauf ${flow.conversation_flow_id}, Agent ${agent.agent_id}\n`);
      }
    } else {
      for (const t of zuAendern) {
        if (!ids[t]) { process.stdout.write(`${t}: noch nicht angelegt\n`); continue; }
        const upd = await call('PATCH', `/update-conversation-flow/${ids[t].conversation_flow_id}`, plaene[t].flow);
        await call('PATCH', `/update-agent/${ids[t].agent_id}`, agentKoerper(t, ids[t].conversation_flow_id));
        process.stdout.write(`${t}: aktualisiert, Ablauf-Version ${upd.version}\n`);
      }
    }
  } else {
    // Trockenlauf: nichts verlässt den Rechner, kein Schlüssel wird gelesen.
    let fehlerGesamt = 0;
    for (const [t, p] of Object.entries(plaene)) {
      const f = pruefe(t, p.flow, p.agent);
      fehlerGesamt += f.length;
      const code = p.flow.nodes.filter((n) => n.type === 'code').map((n) => `${n.id} ${n.code.length} Z.`).join(', ');
      process.stdout.write(
        `${t} ${p.agent.agent_name}: ${p.flow.nodes.length} Knoten, ${(p.flow.tools || []).length} Werkzeuge, ` +
          `${JSON.stringify(p.flow).length} Zeichen JSON${code ? `, Code: ${code}` : ''} — ${f.length ? 'FEHLER: ' + f.join('; ') : 'ok'}\n`,
      );
    }
    process.stdout.write(`Trockenlauf: ${fehlerGesamt} Fehler. Kein Netzaufruf. Anlegen nur mit --create (Freigabe nötig).\n`);
    if (fehlerGesamt) process.exitCode = 1;
  }
}
