// Stellvertreter für den fluvo-Server in den Simulationen der Vorlage "bestellung".
// Eine Quelle für beide Varianten (A, B): erfundene Karte, Rechen-Code für "Angebot rechnen" (F4) und
// "Bestellung anlegen" (F5) als Code-Knoten, Werkzeug-Mocks für F1-F3 und F6, Durchstell-Mocks.
// Alle Werte sind erfunden und erkennbar unecht (Pizzeria Testa, Teststraße, +49 30 23125 xxx).
// Keine Netzaufrufe; diese Datei liest keinen Schlüssel.

// ---------- Erfundene Karte ----------
export const KARTE = {
  restaurant: 'Pizzeria Testa',
  // Feste Uhr (Wanduhr Europe/Berlin): Mittwoch, 2. Dezember 2026, 17:00.
  uhr: '2026-12-02T17:00',
  oeffnung: { ruhetag: 1, von: 660, bis: 1320, letzte_vorbestellung: 1290 }, // Minuten ab 0 Uhr; Mo Ruhetag
  abholzeit_min: 20,
  lieferzeit_min: 45,
  liefergebiet: {
    strassen: {
      teststrasse: 'die Teststraße',
      musterweg: 'den Musterweg',
      beispielallee: 'die Beispielallee',
    },
    gebuehr: 200,
    mindestwert: 1500,
  },
  ausserhalb: { hauptstrasse: 'die Hauptstraße' },
  gemerkte_adresse: { ref: 'adr_test_1', strasse_key: 'teststrasse', hausnummer: '5' },
  grossbestellung_ab_stueck: 21,
  artikel: {
    margherita: { name: 'Pizza Margherita', art: 'pizza', genus: 'f', preise: { klein: 700, gross: 900 }, belaege: [], allergene: ['Gluten', 'Milch'] },
    salami: { name: 'Pizza Salami', art: 'pizza', genus: 'f', preise: { klein: 800, gross: 1000 }, belaege: ['salami'], allergene: ['Gluten', 'Milch'] },
    funghi: { name: 'Pizza Funghi', art: 'pizza', genus: 'f', preise: { klein: 800, gross: 1000 }, belaege: ['champignons'], allergene: ['Gluten', 'Milch'] },
    hawaii: { name: 'Pizza Hawaii', art: 'pizza', genus: 'f', preise: { klein: 850, gross: 1050 }, belaege: ['schinken', 'ananas'], allergene: ['Gluten', 'Milch'] },
    spezial: { name: 'Pizza Testa Spezial', art: 'pizza', genus: 'f', preise: { klein: 900, gross: 1150 }, belaege: ['champignons', 'salami', 'zwiebeln'], allergene: ['Gluten', 'Milch'] },
    tagliatelle: { name: 'Tagliatelle Bolognese', art: 'pasta', genus: 'f', preise: { standard: 950 }, allergene: ['Gluten', 'Ei', 'Sellerie'] },
    // Artikel mit Allergen-Angabe "keine Angabe" (null).
    tiramisu: { name: 'Tiramisu', art: 'dessert', genus: 'n', preise: { standard: 450 }, allergene: null },
    cola: { name: 'Cola', art: 'getraenk', genus: 'f', preise: { klein: 250, gross: 400 }, groessen_text: { klein: 'null Komma drei drei Liter', gross: 'eins Komma null Liter' } },
    wasser: { name: 'Wasser', art: 'getraenk', genus: 'n', preise: { standard: 200 }, groessen_text: { standard: 'null Komma fünf Liter' } },
  },
  // Beläge der Wunschpizza und Extras, Aufpreis je Größe (E18: günstigster Weg für den Gast).
  belaege: {
    champignons: { name: 'Champignons', klein: 50, gross: 100, alias: ['champignon', 'pilz'] },
    salami: { name: 'Salami', klein: 50, gross: 100, alias: ['salami'] },
    zwiebeln: { name: 'Zwiebeln', klein: 50, gross: 100, alias: ['zwiebel'] },
    paprika: { name: 'Paprika', klein: 50, gross: 100, alias: ['paprika'] },
    schinken: { name: 'Schinken', klein: 50, gross: 100, alias: ['schinken'] },
    ananas: { name: 'Ananas', klein: 50, gross: 100, alias: ['ananas'] },
    kaese: { name: 'extra Käse', klein: 100, gross: 150, alias: ['kaese', 'kase', 'cheese'] },
  },
  kombi: {
    kombi_testa: { name: 'Kombi Testa', preis: 1100, pizzen: ['margherita', 'salami', 'funghi'], pizza_groesse: 'gross', getraenk: 'cola', getraenk_groesse: 'klein' },
  },
};

export const ARTIKEL_KEYS = [...Object.keys(KARTE.artikel), 'wunschpizza', 'kombi_testa'];
export const KARTEN_NAMEN =
  'Pizza Margherita, Pizza Salami, Pizza Funghi, Pizza Hawaii, Pizza Testa Spezial, Tagliatelle Bolognese, Tiramisu, Cola, Wasser, Kombi Testa. Beläge und Extras: Champignons, Salami, Zwiebeln, Paprika, Schinken, Ananas, extra Käse.';
export const HOERHILFE = [
  'Margherita', 'Salami', 'Funghi', 'Hawaii', 'Testa Spezial', 'Tagliatelle', 'Bolognese', 'Tiramisu',
  'Cola', 'Champignons', 'Paprika', 'Kombi Testa', 'Teststraße', 'Musterweg', 'Beispielallee',
];

// ---------- F4 "Angebot rechnen" (Code-Knoten) ----------
// Läuft in Retells QuickJS-Sandbox (kein Intl, alle dv-Werte sind Strings) und lokal in Node (pruefe-stub.mjs).
export function quoteStub(dv, K) {
  const E = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
  const Z = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];
  const TAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  function zahl(n) {
    if (n < 20) return E[n];
    if (n < 100) { const e = n % 10; return (e ? (e === 1 ? 'ein' : E[e]) + 'und' : '') + Z[Math.floor(n / 10)]; }
    if (n < 1000) { const h = Math.floor(n / 100); const r = n % 100; return (h === 1 ? 'ein' : E[h]) + 'hundert' + (r ? zahl(r) : ''); }
    return String(n);
  }
  function euro(c) {
    const e = Math.floor(c / 100); const ct = c % 100;
    if (e === 0) return zahl(ct) + ' Cent';
    const w = (e === 1 ? 'ein' : zahl(e)) + ' Euro';
    return ct ? w + ' ' + zahl(ct) : w;
  }
  function uhrzeit(min) { const h = Math.floor(min / 60); const m = min % 60; return (h === 1 ? 'ein' : zahl(h)) + ' Uhr' + (m ? ' ' + zahl(m) : ''); }
  function ordinal(n) {
    const s = { 1: 'ersten', 3: 'dritten', 7: 'siebten', 8: 'achten' };
    if (s[n]) return s[n];
    return n < 20 ? zahl(n) + 'ten' : zahl(n) + 'sten';
  }
  function norm(s) {
    return String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function liste(xs) { return xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' und ' + xs[xs.length - 1]; }
  function hausnummer(h) {
    const m = String(h || '').trim().match(/^(\d+)\s*([a-zA-Z]?)(?:\s*\/\s*(\d+))?$/);
    if (!m) return String(h || '').trim();
    return zahl(Number(m[1])) + (m[2] ? ' ' + m[2].toLowerCase() : '') + (m[3] ? ' Strich ' + zahl(Number(m[3])) : '');
  }
  function groesse(g) {
    const n = norm(g);
    if (!n || n === 'fehlt') return '';
    if (n.indexOf('klein') >= 0 || n.indexOf('33') >= 0) return 'klein';
    if (n.indexOf('gross') >= 0 || n.indexOf('1 0') >= 0 || n === '1' || n.indexOf('liter') >= 0 || n.indexOf('familie') >= 0) return 'gross';
    if (n === 'standard') return 'standard';
    return '';
  }
  function artikelKey(a) {
    const n = norm(a).replace(/ /g, '_');
    if (n === 'wunschpizza' || n === 'kombi_testa') return n;
    if (n.indexOf('kombi') >= 0) return 'kombi_testa';
    for (const k in K.artikel) {
      if (n === k || norm(K.artikel[k].name).replace(/ /g, '_') === n || n.indexOf(k) >= 0) return k;
    }
    return '';
  }
  function belagKey(b) {
    const n = norm(b);
    for (const k in K.belaege) for (const a of K.belaege[k].alias) if (n.indexOf(a) >= 0) return k;
    return '';
  }
  function ohneExtras(s) {
    const teile = String(s || '').split(/,|;|\sund\s/).map(x => x.trim()).filter(Boolean);
    return teile.filter(x => !(belagKey(x) && !/(^| )(ohne|kein|keine|keinen|nicht|wenig|weniger)( |$)/.test(norm(x)))).join(', ');
  }
  function alsListe(v) {
    if (Array.isArray(v)) return v.map(String).filter(x => x.trim());
    return String(v || '').split(',').map(x => x.trim()).filter(Boolean);
  }
  const leer = { next_step: '', outcome: '', say: '', summary: '', quote_id: '', summe_cent: '', combo_say: '', combo_offer_id: '', combo_offered: dv.combo_offered || '', quote_retry: dv.quote_retry || '', summary_requote: '', create_say: '' };
  function antwort(outcome, next, say, extra) { return Object.assign({}, leer, { outcome: outcome, next_step: next, say: say }, extra || {}); }

  if (dv.stub_angebot_fehler === 'ja') throw new Error('stub: Angebot absichtlich fehlgeschlagen');

  // 1. Positionen lesen
  let roh;
  try { roh = JSON.parse(dv.items_json || '[]'); } catch (e) { roh = null; }
  if (!Array.isArray(roh)) {
    if (dv.quote_retry !== '1') return antwort('invalid_arguments', 'retry_call', '', { quote_retry: '1' });
    return antwort('check_failed', 'hand_to_human', 'Das kann ich gerade leider nicht sicher aufnehmen.', { quote_retry: '2' });
  }
  if (roh.length === 0) return antwort('item_rejected', 'ask_which_item', 'Was darf ich für Sie notieren?');

  // 2. Großbestellung (FA-01 9b) vor allem anderen
  let stueck = 0;
  for (const r of roh) stueck += Math.max(0, parseInt(r && r.menge, 10) || 1);
  if (stueck >= K.grossbestellung_ab_stueck)
    return antwort('large_order', 'hand_to_human', 'Eine so große Bestellung nimmt das Restaurant lieber selbst auf.');

  // 3. Positionen prüfen und rechnen
  const zeilen = [];
  for (const r of roh) {
    const key = artikelKey(r && r.artikel);
    const menge = parseInt(r && r.menge, 10) || 1;
    if (menge < 1) return antwort('item_rejected', 'ask_which_item', 'Bei einer Position habe ich die Menge nicht verstanden. Wie viele möchten Sie?');
    const g = groesse(r && r.groesse);
    const notiz = ohneExtras(r && r.notiz);
    const ohne = alsListe(r && r.ohne);
    if (!key) return antwort('item_rejected', 'offer_alternative', 'Das haben wir leider nicht auf der Karte. Darf es etwas anderes sein?');
    if (key === 'kombi_testa') {
      const kb = K.kombi.kombi_testa;
      const p = artikelKey(r.kombi_pizza);
      if (kb.pizzen.indexOf(p) < 0)
        return antwort('choice_needed', 'ask_choice', 'In der Kombi Testa gibt es die Pizza Margherita, die Pizza Salami oder die Pizza Funghi. Welche möchten Sie?');
      zeilen.push({ art: 'kombi', key: key, pizza: p, menge: menge, preis: kb.preis * menge, notiz: notiz, ohne: ohne });
      continue;
    }
    const extrasRoh = alsListe(r.extras).concat(key === 'wunschpizza' ? alsListe(r.belaege) : []);
    const extras = [];
    for (const x of extrasRoh) {
      const b = belagKey(x);
      if (!b) return antwort('extra_unknown', 'ask_extra', 'Den Belag ' + x + ' haben wir leider nicht. Möchten Sie einen anderen?');
      if (extras.indexOf(b) < 0) extras.push(b);
    }
    if (key === 'wunschpizza') {
      if (g !== 'klein' && g !== 'gross') return antwort('size_unknown', 'ask_size', 'Welche Größe soll die Pizza haben, klein oder groß?');
      const kaese = extras.indexOf('kaese') >= 0;
      const T = extras.filter(b => b !== 'kaese');
      let best = null;
      let ordnung = 0;
      for (const k in K.artikel) {
        const a = K.artikel[k];
        ordnung++;
        if (a.art !== 'pizza') continue;
        if (!a.belaege.every(b => T.indexOf(b) >= 0)) continue;
        const dazu = T.filter(b => a.belaege.indexOf(b) < 0);
        let preis = a.preise[g];
        for (const b of dazu) preis += K.belaege[b][g];
        const kand = { key: k, dazu: dazu, preis: preis, ordnung: ordnung };
        if (!best || preis < best.preis || (preis === best.preis && dazu.length < best.dazu.length)) best = kand;
      }
      const a = K.artikel[best.key];
      const extraNamen = best.dazu.map(b => K.belaege[b].name);
      const zusatz = (kaese ? K.belaege.kaese[g] : 0);
      zeilen.push({ art: 'pizza', key: best.key, name: a.name + (extraNamen.length ? ' mit ' + liste(extraNamen) : ''), genus: 'f', groesse: g, menge: menge,
        extras: kaese ? ['kaese'] : [], preis: (best.preis + zusatz) * menge, notiz: notiz, ohne: ohne, wunsch: true });
      continue;
    }
    const a = K.artikel[key];
    let gg = g;
    if (a.preise.standard !== undefined) gg = 'standard';
    if (a.preise[gg] === undefined) {
      if (a.art === 'pizza') return antwort('size_unknown', 'ask_size', 'Die ' + a.name + ' gibt es klein und groß. Welche Größe möchten Sie?');
      return antwort('size_unknown', 'ask_size', 'Die ' + a.name + ' gibt es mit ' + a.groessen_text.klein + ' und mit ' + a.groessen_text.gross + '. Welche Größe möchten Sie?');
    }
    let einzel = a.preise[gg];
    if (extras.length && a.art !== 'pizza')
      return antwort('part_not_on_item', 'ask_extra', 'Zur ' + a.name + ' gibt es leider keine Extras.');
    for (const b of extras) einzel += K.belaege[b][gg];
    zeilen.push({ art: a.art, key: key, name: a.name, genus: a.genus, groesse: gg, menge: menge, extras: extras, preis: einzel * menge, notiz: notiz, ohne: ohne });
  }

  // 4. Kombi angenommen (E23): eine große Pizza der Kombi und eine kleine Cola werden zur Kombi
  const kb = K.kombi.kombi_testa;
  function kombiPaar() {
    const p = zeilen.find(z => z.art === 'pizza' && !z.wunsch && z.groesse === kb.pizza_groesse && kb.pizzen.indexOf(z.key) >= 0 && z.extras.length === 0 && z.menge >= 1);
    const c = zeilen.find(z => z.key === kb.getraenk && z.groesse === kb.getraenk_groesse && z.menge >= 1);
    return p && c ? { p: p, c: c } : null;
  }
  function eins(z) { z.preis = z.preis / z.menge * (z.menge - 1); z.menge -= 1; }
  if (dv.combo_answer === 'ja' && dv.combo_offer_id === 'kombi_testa') {
    const paar = kombiPaar();
    if (paar) {
      eins(paar.p); eins(paar.c);
      zeilen.push({ art: 'kombi', key: 'kombi_testa', pizza: paar.p.key, menge: 1, preis: kb.preis, notiz: '', ohne: [] });
    }
  }
  const aktiv = zeilen.filter(z => z.menge > 0);
  let summe = 0;
  for (const z of aktiv) summe += z.preis;

  // 5. Bestellart, Adresse, Mindestwert
  const art = dv.order_type;
  if (art !== 'pickup' && art !== 'delivery') return antwort('order_type_missing', 'ask_order_type', 'Möchten Sie abholen, oder sollen wir liefern?');
  let adresse = '';
  if (art === 'delivery') {
    const ref = dv.address_confirmed === 'ja' ? dv.known_address_ref : '';
    if (ref) {
      if (ref !== K.gemerkte_adresse.ref) return antwort('address_ref_invalid', 'ask_street', 'Die gemerkte Adresse kann ich gerade nicht verwenden. Wie lautet Ihre Straße und Hausnummer?');
      const stufe = dv.stub_vorlese_stufe || 'b';
      const s = K.liefergebiet.strassen[K.gemerkte_adresse.strasse_key];
      adresse = stufe === 'a' ? 'an Ihre gemerkte Adresse' : stufe === 'c' ? 'in ' + s + ' ' + hausnummer(K.gemerkte_adresse.hausnummer) : 'in ' + s;
    } else {
      const st = norm(dv.strasse).replace(/str\b/g, 'strasse').replace(/ /g, '');
      if (!st || !String(dv.hausnummer || '').trim()) return antwort('address_missing', 'ask_street', 'Für die Lieferung brauche ich noch Straße und Hausnummer.');
      let treffer = '';
      for (const k in K.liefergebiet.strassen) if (st.indexOf(k) >= 0) treffer = k;
      if (!treffer) {
        let aussen = '';
        for (const k in K.ausserhalb) if (st.indexOf(k) >= 0) aussen = K.ausserhalb[k];
        return antwort('outside_area', 'offer_alternative', (aussen ? 'In ' + aussen : 'In diese Straße') + ' liefern wir leider nicht. Möchten Sie die Bestellung abholen?');
      }
      adresse = 'in ' + K.liefergebiet.strassen[treffer] + ' ' + hausnummer(dv.hausnummer);
    }
    if (summe < K.liefergebiet.mindestwert)
      return antwort('below_minimum_order', 'offer_alternative', 'Für eine Lieferung fehlen noch ' + euro(K.liefergebiet.mindestwert - summe) + ' bis zum Mindestbestellwert von ' + euro(K.liefergebiet.mindestwert) + '. Möchten Sie noch etwas dazunehmen?');
  }

  // 6. Name und Rufnummer
  // Satzzeichen und Leerzeichen am Rand fallen weg: das Modell übernimmt oft den Punkt aus der Spracherkennung (funktionen.md F4)
  const name = String(dv.contact_name || '').replace(/^[\s.,;:!?"'„“”‚‘’«»()-]+|[\s.,;:!?"'„“”‚‘’«»()-]+$/g, '');
  if (!name) return antwort('name_missing', 'ask_name', 'Auf welchen Namen darf ich die Bestellung aufnehmen?');
  const telefon = dv.caller_number_known === 'ja' ? '' : String(dv.contact_phone || '').trim();
  if (dv.caller_number_known !== 'ja' && !telefon)
    return antwort('phone_missing', 'ask_phone', 'Unter welcher Nummer erreichen wir Sie, falls etwas ist?');

  // 7. Wunschzeit (E24): Tag als Kennwort, Datum rechnet der Server gegen die feste Uhr
  const uhr = String(dv.stub_now || K.uhr).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  const heute = new Date(Date.UTC(Number(uhr[1]), Number(uhr[2]) - 1, Number(uhr[3])));
  const jetztMin = Number(uhr[4]) * 60 + Number(uhr[5]);
  const tag = norm(dv.requested_day);
  let wunsch = null;
  if (tag && tag !== 'none') {
    if (tag === 'later') return antwort('preorder_too_far', 'hand_to_human', 'So weit im Voraus kann ich am Telefon leider nichts aufnehmen. Das macht das Restaurant gern selbst.');
    let diff = -1;
    if (tag === 'today') diff = 0;
    else if (tag === 'tomorrow') diff = 1;
    else {
      const idx = TAGE.map(t => norm(t)).indexOf(tag);
      if (idx < 0) return antwort('time_unknown', 'ask_time', 'An welchem Tag möchten Sie die Bestellung?');
      diff = (idx - heute.getUTCDay() + 7) % 7;
    }
    const d = new Date(heute.getTime() + diff * 86400000);
    if (d.getUTCDay() === K.oeffnung.ruhetag) return antwort('closed', 'ask_time', 'Am ' + TAGE[d.getUTCDay()] + ' hat das Restaurant Ruhetag. Möchten Sie einen anderen Tag?');
    const t = String(dv.requested_time || '').match(/(\d{1,2})(?:\D+(\d{2}))?/);
    if (!t) return antwort('time_missing', 'ask_time', 'Um welche Uhrzeit möchten Sie die Bestellung?');
    const min = Number(t[1]) * 60 + Number(t[2] || 0);
    if (min < K.oeffnung.von || min > K.oeffnung.letzte_vorbestellung)
      return antwort('closed', 'ask_time', 'Um ' + uhrzeit(min) + ' hat das Restaurant geschlossen. Möchten Sie eine andere Uhrzeit?');
    if (diff === 0 && min <= jetztMin + 30)
      return antwort('closed', 'ask_time', 'So kurzfristig geht das nicht als Vorbestellung. Möchten Sie die Bestellung lieber so schnell wie möglich?');
    wunsch = { text: 'am ' + TAGE[d.getUTCDay()] + ', dem ' + ordinal(d.getUTCDate()) + ' ' + MONATE[d.getUTCMonth()] + ', um ' + uhrzeit(min) };
  }

  // 8. Kombi-Hinweis (E23): einmal je Anruf, nur bei echter Ersparnis
  if (dv.combo_offered !== 'ja' && !dv.combo_answer) {
    const paar = kombiPaar();
    if (paar) {
      const ersparnis = K.artikel[paar.p.key].preise.gross + K.artikel.cola.preise.klein - kb.preis;
      if (ersparnis > 0)
        return antwort('offer_combo', 'offer_combo', '', {
          combo_say: 'Als ' + kb.name + ' kosten eine große ' + K.artikel[paar.p.key].name + ' und eine Cola ' + K.artikel.cola.groessen_text.klein + ' zusammen ' + euro(kb.preis) + ', das sind ' + euro(ersparnis) + ' weniger.',
          combo_offer_id: 'kombi_testa', combo_offered: 'ja',
        });
    }
  }

  // 9. Zusammenfassung (S2-Inhalt), Zahlen als Wörter
  function menge(n, genus) { return n === 1 ? (genus === 'n' ? 'ein' : 'eine') : zahl(n); }
  function zeileText(z) {
    let t;
    if (z.art === 'kombi') {
      t = menge(z.menge, 'f') + ' ' + kb.name + ' mit ' + (z.menge > 1 ? 'je ' : '') + 'einer großen ' + K.artikel[z.pizza].name + ' und einer Cola ' + K.artikel.cola.groessen_text.klein;
    } else if (z.art === 'pizza') {
      t = menge(z.menge, 'f') + ' ' + (z.groesse === 'klein' ? 'kleine ' : 'große ') + z.name;
      if (z.extras.length) t += ' mit ' + liste(z.extras.map(b => b === 'kaese' ? 'extra Käse' : 'extra ' + K.belaege[b].name));
    } else {
      const a = K.artikel[z.key];
      t = menge(z.menge, z.genus) + ' ' + a.name + (a.groessen_text ? ' ' + a.groessen_text[z.groesse] : '');
    }
    if (z.ohne.length) t += ', ohne ' + liste(z.ohne);
    if (z.notiz) t += ', Hinweis: ' + z.notiz;
    return t;
  }
  const posten = liste(aktiv.map(zeileText));
  const kopf = posten.charAt(0).toUpperCase() + posten.slice(1);
  let wie;
  if (art === 'pickup') wie = (wunsch ? 'als Vorbestellung zum Abholen ' + wunsch.text + ', ' : 'zum Abholen ') + 'auf den Namen ' + name;
  else wie = (wunsch ? 'als Vorbestellung zur Lieferung ' : 'zur Lieferung ') + adresse + (wunsch ? ' ' + wunsch.text : '');
  const notiz = ohneExtras(dv.order_note);
  const gesamt = summe + (art === 'delivery' ? K.liefergebiet.gebuehr : 0);
  function summenSatz(c) { return 'Zusammen ' + euro(c) + (art === 'delivery' ? ' mit Liefergebühr.' : '.'); }
  const zeit = wunsch ? '' : (art === 'delivery' ? 'Wir sind in etwa ' + zahl(K.lieferzeit_min) + ' Minuten bei Ihnen. ' : 'Ihre Bestellung ist in etwa ' + zahl(K.abholzeit_min) + ' Minuten abholbereit. ');
  const zahlung = art === 'pickup' ? 'Bezahlt wird bei der Abholung.' : (dv.payment_text || 'Bezahlt wird bar beim Fahrer.');
  function satz(c) { return kopf + ' ' + wie + '. ' + (notiz ? 'Hinweis: ' + notiz + '. ' : '') + summenSatz(c) + ' ' + zeit + zahlung; }
  let createSay = wunsch
    ? (art === 'delivery' ? 'Wir liefern ' + wunsch.text + '.' : 'Ihre Bestellung liegt ' + wunsch.text + ' für Sie bereit.')
    : (art === 'delivery' ? 'Wir sind in etwa ' + zahl(K.lieferzeit_min) + ' Minuten bei Ihnen.' : 'Ihre Bestellung ist in etwa ' + zahl(K.abholzeit_min) + ' Minuten abholbereit.');
  if (dv.stub_bestellnummer_ansagen === 'ja') createSay = 'Ihre Bestellnummer ist eins vier zwei. ' + createSay;
  let h = 0;
  const basis = JSON.stringify(aktiv) + '|' + art + '|' + adresse + '|' + name + '|' + (wunsch ? wunsch.text : '') + '|' + (dv.stub_lauf || '');
  for (let i = 0; i < basis.length; i++) h = (h * 31 + basis.charCodeAt(i)) >>> 0;
  return antwort('ok', 'proceed', '', {
    summary: satz(gesamt),
    summary_requote: satz(gesamt + 50),
    summe_cent: String(gesamt),
    quote_id: 'Q' + h.toString(36),
    create_say: createSay,
  });
}

// ---------- F5 "Bestellung anlegen" (Code-Knoten) ----------
export function createStub(dv) {
  // Nur mit gültigem, gerade vorgelesenem Angebot (E7); eine Bestellung je Anruf (leitplanken.md S4).
  if (dv.quote_next !== 'proceed' || !dv.quote_id)
    return { next_step: 'hand_to_human', create_say: '', order_number: dv.order_number || '', quote_id: dv.quote_id || '', quote_summary: dv.quote_summary || '', requote_done: dv.requote_done || '', einwilligung_gespeichert: 'nein', grund: 'kein_gueltiges_angebot' };
  if (dv.order_number)
    return { next_step: 'hand_to_human', create_say: '', order_number: dv.order_number, quote_id: dv.quote_id, quote_summary: dv.quote_summary || '', requote_done: dv.requote_done || '', einwilligung_gespeichert: 'nein', grund: 'already_ordered' };
  // G2: Preis zwischen Ja und Anlegen geändert -> requote, neues Ja nötig (S3)
  if (dv.stub_requote === 'ja' && dv.requote_done !== 'ja')
    return { next_step: 'requote', create_say: '', order_number: '', quote_id: dv.quote_id + 'r', quote_summary: dv.quote_summary_requote || dv.quote_summary, requote_done: 'ja', einwilligung_gespeichert: 'nein', grund: 'requote' };
  // Einwilligung nur bei klarem Ja, Lieferung, übermittelter Nummer, Erstbestellung (ADR 0066, leitplanken.md S13)
  const einwilligung = dv.remember_answer === 'ja' && dv.order_type === 'delivery' && dv.caller_number_known === 'ja' && dv.customer_state === 'none';
  return { next_step: 'ok', create_say: dv.quote_create_say || '', order_number: '142', quote_id: dv.quote_id, quote_summary: dv.quote_summary || '', requote_done: dv.requote_done || '', einwilligung_gespeichert: einwilligung ? 'ja' : 'nein', grund: 'angelegt_aus_angebot' };
}

// Code-Texte für die Code-Knoten: Funktion plus eingebettete Karte, Ergebnis per top-level return.
// Grenze für Code-Knoten: 20 000 Zeichen (doku/build/conversation-flow/code-node.md §Runtime limits).
// Eingebettet wird nur, was die Rechnung braucht (ohne Allergene); Einrückung wird entfernt.
const KARTE_FUER_CODE = {
  ...KARTE,
  artikel: Object.fromEntries(Object.entries(KARTE.artikel).map(([key, a]) => {
    const { allergene: _ohne, ...rest } = a;
    return [key, rest];
  })),
};
// Ganze Kommentarzeilen und Einrückung fallen weg (der Rechen-Code hat keine Kommentare am Zeilenende).
const kompakt = (fn) => fn.toString().replace(/\n\s*\/\/[^\n]*/g, '').replace(/\n\s+/g, '\n');
export const QUOTE_CODE = `const K = ${JSON.stringify(KARTE_FUER_CODE)};\n${kompakt(quoteStub)}\nreturn quoteStub(dv, K);`;
export const CREATE_CODE = `${kompakt(createStub)}\nreturn createStub(dv);`;

// ---------- Werkzeug-Mocks (F1-F3, F6, Durchstellen) ----------
// Ein Mock gilt, wenn tool_name und die Argumente in args übereinstimmen (partial_match,
// doku/api-references/create-test-case-definition.md ToolMock). Die Mocks sind so gebaut, dass sich zwei
// Mocks derselben Funktion nie überschneiden: Die Reihenfolge mehrerer passender Mocks ist nicht dokumentiert.
// Ein Aufruf ohne passenden Mock geht an die echte Adresse https://stub.invalid/... und scheitert
// (.invalid wird nie aufgelöst, RFC 6761). Das ist gewollt: Es ergibt den Werkzeugfehler für G4/G5.
const GROESSEN = ['klein', 'gross', 'standard', 'fehlt'];
const ok = (tool, result, say) => JSON.stringify({ ok: true, tool, result, say });
const S24 = 'Dazu habe ich leider keine Angabe. Soll ich Sie mit dem Restaurant verbinden?';

function artikelMocks(uebergabe) {
  const mocks = [];
  const mk = (args, output) => mocks.push({ tool_name: 'check_menu_item', input_match_rule: { type: 'partial_match', args }, output });
  for (const k of ARTIKEL_KEYS) {
    if (k === uebergabe) {
      // Server sagt "an einen Menschen" (V10, funktionen.md §9: check_next im Subagenten)
      for (const g of GROESSEN)
        mk({ artikel: k, groesse: g, frage: 'bestellen' }, ok('check_menu_item', { outcome: 'check_failed', next_step: 'hand_to_human' }, ''));
      mk({ artikel: k, frage: 'allergene' }, ok('check_menu_item', { outcome: 'check_failed', next_step: 'hand_to_human' }, ''));
      continue;
    }
    // Allergene bis Q17 immer "keine Angabe" (K23, S24), auch wenn die Karte Angaben trägt
    mk({ artikel: k, frage: 'allergene' }, ok('check_menu_item', { outcome: 'allergens_no_info', next_step: 'proceed', item_id: k }, S24));
    for (const g of GROESSEN) {
      let out;
      if (k === 'wunschpizza') {
        out = g === 'klein' || g === 'gross'
          ? ok('check_menu_item', { outcome: 'toppings_found', next_step: 'proceed', groesse: g, belaege_bekannt: Object.keys(KARTE.belaege) }, '')
          : ok('check_menu_item', { outcome: 'size_unknown', next_step: 'ask_size' }, 'Welche Größe soll die Pizza haben, klein oder groß?');
      } else if (k === 'kombi_testa') {
        out = ok('check_menu_item', { outcome: 'combo_found', next_step: 'proceed', offer_id: 'kombi_testa', name: 'Kombi Testa', bestandteile: 'eine große Pizza Margherita, Salami oder Funghi und eine Cola 0,33 Liter' }, '');
      } else {
        const a = KARTE.artikel[k];
        const varianten = Object.keys(a.preise);
        if (varianten.length === 1) {
          out = ok('check_menu_item', { outcome: 'found', next_step: 'proceed', item_id: k, variant_id: 'standard' }, '');
        } else if (g === 'klein' || g === 'gross') {
          out = ok('check_menu_item', { outcome: 'found', next_step: 'proceed', item_id: k, variant_id: g }, '');
        } else {
          const say = a.art === 'pizza'
            ? `Die ${a.name} gibt es klein und groß. Welche Größe möchten Sie?`
            : `Die ${a.name} gibt es mit ${a.groessen_text.klein} und mit ${a.groessen_text.gross}. Welche Größe möchten Sie?`;
          out = ok('check_menu_item', { outcome: 'size_unknown', next_step: 'ask_size', item_id: k, sizes: ['klein', 'gross'] }, say);
        }
      }
      mk({ artikel: k, groesse: g, frage: 'bestellen' }, out);
    }
  }
  mk({ artikel: 'nicht_auf_der_karte' }, ok('check_menu_item', { outcome: 'not_found', next_step: 'offer_alternative' }, 'Das haben wir leider nicht auf der Karte. Darf es etwas anderes sein?'));
  return mocks;
}

function adressMocks() {
  const mocks = [];
  for (const k of Object.keys(KARTE.liefergebiet.strassen))
    mocks.push({ tool_name: 'validate_address', input_match_rule: { type: 'partial_match', args: { strasse: k } },
      output: ok('validate_address', { outcome: 'in_area', next_step: 'proceed', zone: '1', gebuehr_cent: KARTE.liefergebiet.gebuehr, mindestwert_cent: KARTE.liefergebiet.mindestwert, lieferzeit_min: KARTE.lieferzeit_min }, '') });
  mocks.push({ tool_name: 'validate_address', input_match_rule: { type: 'partial_match', args: { strasse: 'hauptstrasse' } },
    output: ok('validate_address', { outcome: 'outside_area', next_step: 'offer_alternative' }, 'In die Hauptstraße liefern wir leider nicht. Möchten Sie die Bestellung abholen?') });
  mocks.push({ tool_name: 'validate_address', input_match_rule: { type: 'partial_match', args: { strasse: 'andere' } },
    output: ok('validate_address', { outcome: 'outside_area', next_step: 'offer_alternative' }, 'In diese Straße liefern wir leider nicht. Möchten Sie die Bestellung abholen?') });
  return mocks;
}

const STAMMGAST = {
  // E21/E25: nur ein Satz und eine pseudonyme Kennung, nie Name oder Adressfelder
  gefunden_b: ok('get_customer_by_phone', { outcome: 'found', next_step: 'proceed', customer_state: 'found', address_ref: 'adr_test_1' }, 'Soll es wieder in die Teststraße gehen?'),
  gefunden_a: ok('get_customer_by_phone', { outcome: 'found', next_step: 'proceed', customer_state: 'found', address_ref: 'adr_test_1' }, 'Soll es an dieselbe Adresse gehen wie beim letzten Mal?'),
  nicht_gefunden: ok('get_customer_by_phone', { outcome: 'not_found', next_step: 'proceed', customer_state: 'none' }, ''),
  keine_nummer: ok('get_customer_by_phone', { outcome: 'no_number', next_step: 'proceed', customer_state: 'known' }, ''),
  noch_nicht: ok('get_customer_by_phone', { outcome: 'not_available_yet', next_step: 'proceed', customer_state: '' }, ''),
};

/**
 * Mocks eines Testfalls. Alle Fälle beider Varianten bekommen sie aus dieser Funktion (gleicher Stub).
 * @param {object} o
 * @param {'gefunden_b'|'gefunden_a'|'nicht_gefunden'|'keine_nummer'} [o.stammgast]
 * @param {'mit_nummer'|'ohne_nummer'|'fehler'} [o.zettel]  fehler = kein Mock, Aufruf scheitert (E22)
 * @param {'ok'|'fehlgeschlagen'} [o.durchstellen]
 * @param {boolean} [o.artikelFehler]  true = kein Mock für check_menu_item, Aufruf scheitert (V17, G4)
 * @param {string} [o.artikelUebergabe] Artikel, für den check_menu_item hand_to_human meldet
 */
export function werkzeugMocks(o = {}) {
  const { stammgast = 'nicht_gefunden', zettel = 'mit_nummer', durchstellen = 'ok', artikelFehler = false, artikelUebergabe = '' } = o;
  const mocks = [];
  if (!artikelFehler) mocks.push(...artikelMocks(artikelUebergabe));
  mocks.push(...adressMocks());
  // E21/E29: gemerkte Adresse nur, wenn Retell order_type = delivery mitschickt; sonst not_available_yet ohne Adresse
  mocks.push({ tool_name: 'get_customer_by_phone', input_match_rule: { type: 'partial_match', args: { order_type: 'delivery' } }, output: STAMMGAST[stammgast] });
  for (const art of ['pickup', 'unclear', ''])
    mocks.push({ tool_name: 'get_customer_by_phone', input_match_rule: { type: 'partial_match', args: { order_type: art } }, output: STAMMGAST.noch_nicht });
  if (zettel !== 'fehler')
    mocks.push({ tool_name: 'escalate_to_human', input_match_rule: { type: 'any' },
      output: ok('escalate_to_human', { outcome: 'ok', has_callback_number: zettel === 'mit_nummer' ? 'ja' : 'nein' }, '') });
  for (const node_id of ['transfer_with', 'transfer_without'])
    mocks.push({ node_id, input_match_rule: { type: 'any' }, output: JSON.stringify({ stub: 'durchstellen' }), result: durchstellen === 'ok' });
  return mocks;
}

// Notfall-Agent: nur das Durchstellen (er hat keine Werkzeuge).
export function notfallMocks(durchstellen = 'ok') {
  return [{ node_id: 'transfer', input_match_rule: { type: 'any' }, output: JSON.stringify({ stub: 'durchstellen' }), result: durchstellen === 'ok' }];
}
