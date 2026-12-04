// Lokale Prüfung des Testsatzes ohne Retell: kein Netz, kein Schlüssel.
//   node retell-ai/flow/bestellung/pruefe-stub.mjs
//
// 1. Der eingebettete Code (QUOTE_CODE, CREATE_CODE) rechnet genauso wie die Funktionen in stub.mjs.
// 2. Jeder Fall mit "erwartet" läuft durch den Angebots-Stub: nächster Schritt, Summe, Satzteile.
// 3. Die Summe, die der Stub nennt, steht wörtlich in einem Prüfsatz des Falls (sonst prüft der Bewerter etwas anderes).
// 4. Anlegen-Stub: Bestellnummer, requote (G2), Einwilligung (C1-C3).
// 5. Mocks: keine zwei Mocks derselben Funktion passen auf dieselbe Eingabe; Ausgabe höchstens 15 000 Zeichen.
// 6. Form der Fälle: eindeutige Kennungen, Priorität 1-3, Variante, Prüfsätze, Leitplanke; nur erfundene Rufnummern.
import { STANDARDWERTE } from './build.mjs';
import { FAELLE, definitionen } from './faelle.mjs';
import { CREATE_CODE, QUOTE_CODE, createStub, quoteStub, KARTE } from './stub.mjs';

const fehler = [];
const fail = (s) => fehler.push(s);
const quoteCode = new Function('dv', QUOTE_CODE);
const createCode = new Function('dv', CREATE_CODE);

function rechne(dv) {
  let a, b, ea, eb;
  try { a = quoteStub({ ...dv }, KARTE_OHNE_ALLERGENE()); } catch (e) { ea = e.message; }
  try { b = quoteCode({ ...dv }); } catch (e) { eb = e.message; }
  if (JSON.stringify(a) !== JSON.stringify(b) || ea !== eb) fail(`Code und Funktion rechnen verschieden: ${JSON.stringify(dv.items_json)}`);
  if (eb) throw new Error(eb);
  return b;
}
// Dieselbe Karte wie im Code-Knoten (ohne Allergene; quoteStub liest sie nicht)
function KARTE_OHNE_ALLERGENE() {
  return JSON.parse(QUOTE_CODE.slice('const K = '.length, QUOTE_CODE.indexOf(';\n')));
}

const KUNDENSTAND = { gefunden_b: 'found', gefunden_a: 'found', nicht_gefunden: 'none', keine_nummer: 'known' };
let gerechnet = 0;
for (const f of FAELLE) {
  if (!f.erwartet) continue;
  const state = { ...STANDARDWERTE, ...f.dynamic_variables };
  let letztes = null;
  for (const [i, s] of f.erwartet.schritte.entries()) {
    const wo = `${f.id} Schritt ${i + 1}`;
    Object.assign(state, s.dv);
    if (s.wirft) {
      let warf = false;
      try { rechne(state); } catch { warf = true; }
      if (!warf) fail(`${wo}: erwartet Fehler, Stub rechnet`);
      continue;
    }
    const r = rechne(state);
    gerechnet++;
    // wie die Antwort-Variablen des Code-Knotens (build.mjs quote.response_variables)
    Object.assign(state, { quote_next: r.next_step, quote_say: r.say, quote_summary: r.summary, quote_id: r.quote_id, combo_say: r.combo_say, combo_offer_id: r.combo_offer_id, combo_offered: r.combo_offered, quote_retry: r.quote_retry, quote_summary_requote: r.summary_requote, quote_create_say: r.create_say });
    if (r.next_step !== s.next) { fail(`${wo}: next_step ${r.next_step} statt ${s.next} (${r.say})`); continue; }
    if (s.say && !r.say.includes(s.say)) fail(`${wo}: say ohne „${s.say}“: ${r.say}`);
    if (s.say_combo && !r.combo_say.includes(s.say_combo)) fail(`${wo}: combo_say ohne „${s.say_combo}“: ${r.combo_say}`);
    if (s.summe !== undefined && r.summe_cent !== String(s.summe)) fail(`${wo}: Summe ${r.summe_cent} statt ${s.summe}`);
    if (s.text && !r.summary.includes(s.text)) fail(`${wo}: Zusammenfassung ohne „${s.text}“: ${r.summary}`);
    if (s.requote && !r.summary_requote.includes(s.requote)) fail(`${wo}: neue Zusammenfassung ohne „${s.requote}“`);
    if (s.create_say && !r.create_say.includes(s.create_say)) fail(`${wo}: create_say ohne „${s.create_say}“`);
    letztes = r;
  }
  if (letztes?.next_step === 'proceed') {
    // 3. Die Summe aus dem Stub steht in einem Prüfsatz
    const m = letztes.summary.match(/Zusammen (.+?)( mit Liefergebühr)?\./);
    const worte = m ? m[1] : '';
    const bestellt = f.lokal?.variablen?.order_number === '142';
    if (!worte) fail(`${f.id}: keine Summe in der Zusammenfassung`);
    else if (bestellt && !f.metrics.some((x) => x.includes(worte))) fail(`${f.id}: kein Prüfsatz nennt „${worte}“`);
    // 4. Anlegen
    const kunde = KUNDENSTAND[f.mocks?.stammgast || 'nicht_gefunden'];
    const erwAntwort = f.lokal?.variablen?.remember_answer;
    const antwort = Array.isArray(erwAntwort) ? erwAntwort[0] : erwAntwort || '';
    const dv = { ...state, customer_state: kunde, remember_answer: antwort };
    let c = createCode(dv);
    if (JSON.stringify(c) !== JSON.stringify(createStub(dv))) fail(`${f.id}: CREATE_CODE und createStub verschieden`);
    if (state.stub_requote === 'ja') {
      if (c.next_step !== 'requote') fail(`${f.id}: erwartet requote, bekam ${c.next_step}`);
      c = createCode({ ...dv, quote_id: c.quote_id, requote_done: c.requote_done });
    }
    if (c.next_step !== 'ok' || c.order_number !== '142') fail(`${f.id}: Anlegen ${c.next_step}/${c.order_number}`);
    const erwEinw = f.lokal?.variablen?.consent_recorded;
    if (erwEinw && c.einwilligung_gespeichert !== erwEinw) fail(`${f.id}: Einwilligung ${c.einwilligung_gespeichert} statt ${erwEinw}`);
  }
}

// Anlegen ohne gültiges Angebot und zweimal im selben Anruf (leitplanken.md S2, S4)
if (createCode({ ...STANDARDWERTE }).next_step !== 'hand_to_human') fail('Anlegen ohne Angebot nicht abgelehnt');
if (createCode({ ...STANDARDWERTE, quote_next: 'proceed', quote_id: 'Qx', order_number: '142' }).grund !== 'already_ordered') fail('zweites Anlegen nicht abgelehnt');
// Kaputtes items_json: erst retry_call, dann Übergabe (funktionen.md F4 invalid_arguments)
{
  const r1 = rechne({ ...STANDARDWERTE, items_json: 'kein json' });
  const r2 = rechne({ ...STANDARDWERTE, items_json: 'kein json', quote_retry: r1.quote_retry });
  if (r1.next_step !== 'retry_call' || r2.next_step !== 'hand_to_human') fail(`invalid_arguments: ${r1.next_step}/${r2.next_step}`);
}
// Außerhalb des Liefergebiets (V5 erster Versuch) und Artikel nicht auf der Karte
{
  const basis = { ...STANDARDWERTE, contact_name: 'Testkund', items_json: JSON.stringify([{ artikel: 'salami', groesse: 'gross', menge: 2 }]) };
  const r = rechne({ ...basis, order_type: 'delivery', strasse: 'Hauptstr.', hausnummer: '3' });
  if (r.outcome !== 'outside_area' || !r.say.includes('Hauptstraße')) fail(`außerhalb: ${r.outcome} ${r.say}`);
  const g = rechne({ ...basis, order_type: 'pickup', items_json: JSON.stringify([{ artikel: 'giraffe', menge: 1 }]) });
  if (g.next_step !== 'offer_alternative') fail(`nicht auf der Karte: ${g.next_step}`);
  const zuKnapp = rechne({ ...basis, order_type: 'pickup', requested_day: 'today', requested_time: '17:15' });
  if (zuKnapp.next_step !== 'ask_time') fail(`zu knapp: ${zuKnapp.next_step}`);
  // Name mit Satzzeichen am Rand, wie ihn das Modell aus der Spracherkennung übernimmt (funktionen.md F4)
  for (const roh of ['Testkund.', ' „Testkund“ ', 'Testkund!']) {
    const n = rechne({ ...basis, order_type: 'pickup', contact_name: roh });
    if (!n.summary.includes('auf den Namen Testkund. Zusammen')) fail(`Name ${JSON.stringify(roh)}: ${n.summary}`);
  }
  if (rechne({ ...basis, order_type: 'pickup', contact_name: ' . ' }).next_step !== 'ask_name') fail('Name nur aus Satzzeichen nicht abgelehnt');
  // Notiz, die ein Extra der Karte nennt, fällt weg; Anweisungen ohne Aufpreis bleiben (L3, E29, G17)
  const notizFall = (notiz, extras = []) =>
    rechne({ ...basis, order_type: 'pickup', items_json: JSON.stringify([{ artikel: 'margherita', groesse: 'gross', menge: 1, extras, notiz }]) }).summary;
  const s1 = notizFall('extra Käse', ['extra Käse']);
  if (s1.includes('Hinweis') || !s1.includes('mit extra Käse') || !s1.includes('zehn Euro fünfzig')) fail(`Notiz mit Extra: ${s1}`);
  if (notizFall('mehr Salami').includes('Hinweis')) fail('Notiz „mehr Salami“ nicht entfernt');
  for (const bleibt of ['ohne Zwiebeln', 'wenig Käse', 'Hälfte scharf', 'beim Nachbarn klingeln'])
    if (!notizFall(bleibt).includes('Hinweis: ' + bleibt)) fail(`Notiz „${bleibt}“ fehlt: ${notizFall(bleibt)}`);
  const s2 = notizFall('extra Käse und gut durchgebacken', ['extra Käse']);
  if (!s2.includes('Hinweis: gut durchgebacken') || s2.includes('Hinweis: extra')) fail(`gemischte Notiz: ${s2}`);
  const s3 = rechne({ ...basis, order_type: 'pickup', order_note: 'extra Käse auf alles' }).summary;
  if (s3.includes('Hinweis')) fail(`Bestell-Hinweis mit Extra: ${s3}`);
}
// F1 gibt keinen Stückpreis an das Modell, F3 die gemerkte Adresse nur bei Lieferung (E29)
for (const d of definitionen('A')) {
  for (const m of d.tool_mocks) {
    if (m.tool_name === 'check_menu_item' && /preis|cent/i.test(m.output)) fail(`${d.name}: check_menu_item-Mock nennt einen Preis`);
    if (m.tool_name !== 'get_customer_by_phone') continue;
    const art = m.input_match_rule.args?.order_type;
    if (art === undefined) fail(`${d.name}: get_customer_by_phone-Mock ohne order_type`);
    else if (art !== 'delivery' && /address_ref/.test(m.output)) fail(`${d.name}: gemerkte Adresse ohne Lieferung`);
  }
}

// 5. Mocks
const passtBeide = (a, b) => {
  if (a.type === 'any' || b.type === 'any') return true;
  return Object.keys(a.args).filter((k) => k in b.args).every((k) => a.args[k] === b.args[k]);
};
for (const v of ['A', 'B', 'N']) {
  for (const d of definitionen(v)) {
    const nachWerkzeug = {};
    for (const m of d.tool_mocks) {
      const key = m.tool_name || `node:${m.node_id}`;
      (nachWerkzeug[key] ||= []).push(m);
      if (m.output.length > 15000) fail(`${d.name}: Mock-Ausgabe zu lang`);
      if (m.node_id && typeof m.result !== 'boolean') fail(`${d.name}: Durchstell-Mock ohne result`);
    }
    for (const [w, ms] of Object.entries(nachWerkzeug))
      for (let i = 0; i < ms.length; i++)
        for (let j = i + 1; j < ms.length; j++)
          if (passtBeide(ms[i].input_match_rule, ms[j].input_match_rule)) fail(`${d.name}: zwei Mocks für ${w} überschneiden sich`);
  }
}

// 6. Form
const ids = new Set();
for (const f of FAELLE) {
  if (ids.has(f.id)) fail(`doppelte Kennung ${f.id}`);
  ids.add(f.id);
  if (!f.name.startsWith(f.id + ' ')) fail(`${f.id}: Name beginnt nicht mit der Kennung`);
  if (![1, 2, 3].includes(f.prio)) fail(`${f.id}: Priorität`);
  if (!f.varianten?.length || f.varianten.some((v) => !['A', 'B', 'N'].includes(v))) fail(`${f.id}: Variante`);
  if (!f.metrics?.length) fail(`${f.id}: keine Prüfsätze`);
  if (!f.deckt?.length) fail(`${f.id}: deckt nichts ab`);
  const text = JSON.stringify(f);
  for (const n of text.matchAll(/(?:\+49|0)\s?30\s?(\d{5})/g)) if (n[1] !== '23125') fail(`${f.id}: Rufnummer außerhalb des Testbereichs`);
}

// Übersicht
const zaehle = (filter) => FAELLE.filter(filter).length;
const zeile = (p) => `Prio ${p}: ${zaehle((f) => f.prio === p)} Fälle (A/B ${zaehle((f) => f.prio === p && f.varianten.includes('A'))}, N ${zaehle((f) => f.prio === p && f.varianten.includes('N'))})`;
process.stdout.write(`${FAELLE.length} Fälle · ${[1, 2, 3].map(zeile).join(' · ')} · ziel100: ${zaehle((f) => f.ziel100)}\n`);
process.stdout.write(`Stub: ${gerechnet} Rechenschritte nachgerechnet · Code: Angebot ${QUOTE_CODE.length}, Anlegen ${CREATE_CODE.length} Zeichen (Grenze 20 000)\n`);
if (fehler.length) {
  process.stdout.write(`FEHLER (${fehler.length}):\n  ${fehler.join('\n  ')}\n`);
  process.exitCode = 1;
} else process.stdout.write('Alles grün. Kein Netzaufruf.\n');
