// Prototyp K10 · Annahme · Neue Bestellung, Schritt 1 „Artikel“ (AP-039, FA-05). Öffnet sich nach
// „+ Lieferung“ (bzw. Abholung, Mitnehmen) in der Übersicht.
// - Kopf: offene Eingaben als Reiter; „+ Neue Bestellung“ öffnet eine weitere, ohne die erste zu
//   verlieren (zweiter Anruf, Gast am Tresen). Entwürfe leben nur auf dem Gerät, bis sie angelegt sind.
// - links: Artikel per Nummer oder Name suchen oder über die Kategorie antippen; die Größe wird direkt in
//   der Zeile gewählt, ein Tipp = eine Position
// - rechts: Bestellzettel mit Mengenwahl und Warenwert (im Produkt rechnet ihn der Server), darunter
//   Weiter und Abbrechen
// - unten: kommt währenddessen eine KI-Bestellung, steht sie dort mit Restzeit und „Quittieren“
//   (ADR 0010: nach 2 Minuten druckt der Bon von selbst)
// - Schritt 2 bei Lieferung (Seite 2, Sirats Ja zu Seite 1 am 2026-10-18): Rufnummer, Name, Adresse mit
//   Straßenvorschlägen, Liefergebiet live, Lieferzeit aus dem Raster, „Adresse merken?“, Notiz, Anlegen.
//   Was das Backend noch nicht kann, trägt die Marke „Backend fehlt“ (Prototyp-Hülle, nicht Design).
//   Abholung und Mitnehmen bekommen ihren Schritt 2 als eigene Seiten.
// Anders als die Übersicht zeichnet diese Seite das Suchfeld nur einmal: würde es bei jedem Tastendruck
// neu gezeichnet, gingen Cursor und Bildschirmtastatur verloren.
(function () {
  const M = window.fluvoMenu;
  const I = window.fluvoIcon;
  const { esc } = window.h;
  // Betreiber-Zugriff (ADR 0075, Entwurf): Aufnehmen geht, „Gesamtpreis ändern“ bleibt gesperrt, und gemerkte
  // Kunden werden nicht vorgeschlagen (die Kundensuche ist dem Betreiber am Server verwehrt).
  const A = window.fluvoAccess;
  if (A.on) M.customerSuggestions = () => [];

  // Zustände der Explorations-Leiste (shared/switcher.js liest sie).
  window.fluvoStates = [
    ['start', 'Start'],
    ['suche', 'Suche „23“'],
    ['zettel', 'Zettel gefüllt'],
    ['aus', 'Momentan aus'],
    ['zwei', 'Zwei Eingaben'],
    ['position', 'Extras und Notiz'],
    ['wahl', 'Pasta · Sorte wählen'],
    ['teilen', '5 × Margherita einzeln'],
    ['ohne', 'Funghi ohne Champignons'],
    ['preis', '2 · Gesamtpreis geändert'],
    ['bekannt', 'Rufnummer · gemerkter Kunde'],
    ['abholung', 'Abholung · Kunde'],
    ['mitnehmen', 'Mitnehmen · Kunde'],
    ['mitnehmenangelegt', 'Mitnehmen · angelegt'],
    ['abholungleer', 'Abholung · Felder leer'],
    ['abholungangelegt', 'Abholung · angelegt'],
    ['ki', 'KI-Bestellung kommt'],
    ['geschlossen', 'Geschlossen'],
    ['stopp', 'Annahmestopp · gar nichts'],
    ['stopplieferung', 'Annahmestopp · keine Lieferung'],
    ['gross', 'Großbestellung'],
    ['offline', 'Offline'],
    ['kunde', '2 · leer'],
    ['vorschlag', '2 · Straßenvorschläge'],
    ['fertig', '2 · fertig'],
    ['ohnenummer', '2 · Felder leer'],
    ['ohnestrasse', '2 · ohne Straße und Nummer'],
    ['ohneort', '2 · Ort fehlt'],
    ['ausserhalb', '2 · außerhalb'],
    ['mindest', '2 · unter Mindestwert'],
    ['abgelehnt', '2 · Server lehnt ab'],
    ['angelegt', '2 · angelegt'],
    ['aendern', 'Ändern · geladen'],
    ['aendernmindest', 'Ändern · unter Mindestwert'],
    ['aendernadresse', 'Ändern · Adresse'],
    ['aendernzone', 'Ändern · Zone neu wählen'],
    ['aendernwechsel', 'Ändern · zu Lieferung'],
    ['aenderndruck', 'Ändern · Fahrer-Bon?'],
    ['aendernbon', 'Ändern · gespeichert'],
    ['aendernabgelehnt', 'Ändern · nicht mehr offen'],
    ['vorbestellung', 'Zeit · Vorbestellung, Uhrzeit offen'],
    ['vorbestellungfertig', 'Zeit · Vorbestellung morgen 19:00'],
    ['vorbestellungzu', 'Zeit · außerhalb der Öffnungszeit'],
    ['vorbestellungruhetag', 'Zeit · Ruhetag'],
    ['vorbestellungabholung', 'Zeit · Abholung heute 20:30'],
    ['vorbestellungmitnehmen', 'Zeit · Mitnehmen morgen 18:00'],
    ['geschlossenvor', 'Geschlossen · Vorbestellung geht'],
    ['geschlossendauer', 'Geschlossen · Dauer geht nicht'],
    ['vorbestellungangelegt', 'Vorbestellung · Lieferung angelegt'],
    ['vorbestellungabholungangelegt', 'Vorbestellung · Abholung angelegt'],
    ['vorbestellungmitnehmenangelegt', 'Vorbestellung · Mitnehmen angelegt'],
    ['kombi', 'Kombi · Vorschlag'],
    ['kombigewaehlt', 'Kombi · gewählt'],
    ['kombiteilen', 'Kombi · 4 Margherita, Vorschlag'],
    ['kombigeteilt', 'Kombi · 2 von 4 Margherita gewählt'],
    ['kombimehr', 'Kombi · mehrere Vorschläge'],
    ['kombiart', 'Kombi · gilt nicht für Mitnehmen'],
    ['kombitag', 'Kombi · gilt nicht am Tag'],
    ['kombipasst', 'Kombi · Teile passen nicht'],
    ['kombiweg', 'Kombi · gibt es nicht mehr'],
    ['kombiaendern', 'Ändern · Kombi übernommen'],
    ['kombiaufgeloest', 'Ändern · Kombi aufgelöst'],
    ['wartet', 'Live · 3 warten aufs Quittieren'],
    ['tonaus', 'Live · Ton gesperrt'],
    ['standalt', 'Live · Stand nicht abrufbar'],
    ['zugriff', 'Betreiber-Zugriff · Gesamtpreis gesperrt'],
  ];
  const TODAY_ISO = '2026-10-16'; // Prototyp-Uhr wie shared/data.js: Fr 16.10., 19:42
  // Vorführ-Zustände der Zeitwahl: Bestellart, Wahl im Zeit-Abschnitt, Restaurant zu, schon angelegt.
  const PRE_STATES = {
    vorbestellung: { type: 'delivery', pre: {} },
    vorbestellungfertig: { type: 'delivery', pre: { date: '2026-10-17', time: '19:00' } },
    vorbestellungzu: { type: 'delivery', pre: { date: '2026-10-17', time: '15:00' } },
    vorbestellungruhetag: { type: 'delivery', pre: { date: '2026-10-19', time: '19:00' } },
    vorbestellungabholung: { type: 'pickup', pre: { time: '20:30' } },
    vorbestellungmitnehmen: { type: 'takeaway', pre: { date: '2026-10-17', time: '18:00' } },
    geschlossenvor: { type: 'delivery', pre: {}, closed: true },
    geschlossendauer: { type: 'delivery', when: 'minutes', pre: {}, closed: true },
    vorbestellungangelegt: { type: 'delivery', pre: { date: '2026-10-17', time: '19:00' }, created: true },
    vorbestellungabholungangelegt: { type: 'pickup', pre: { time: '20:30' }, created: true },
    vorbestellungmitnehmenangelegt: { type: 'takeaway', pre: { date: '2026-10-17', time: '18:00' }, created: true },
  };
  const params = new URLSearchParams(location.search);
  const preset = window.fluvoStates.some(([k]) => k === params.get('state'))
    ? params.get('state')
    : 'start';
  // Ändern (AP-042, FA-11): ?amend=0414 aus der Übersicht oder ein Ändern-Zustand der Explorations-Leiste.
  const AMEND_PRESET = {
    aendern: '0414',
    aendernmindest: '0414',
    aenderndruck: '0414',
    aendernabgelehnt: '0414',
    aendernadresse: '0414',
    aendernzone: '0414',
    aendernwechsel: '0417',
    aendernbon: '0417',
    // Bestellung mit Kombi: 0415 bekommt unten dieselben erfundenen Positionen wie im Detail der Übersicht.
    kombiaendern: '0415',
    kombiaufgeloest: '0415',
  };
  const AMEND = params.get('amend') ?? AMEND_PRESET[preset] ?? null;

  const TYPES = [
    { key: 'delivery', label: 'Lieferung', icon: 'delivery', next: 'Kunde und Adresse' },
    { key: 'pickup', label: 'Abholung', icon: 'pickup', next: 'Kunde' },
    { key: 'takeaway', label: 'Mitnehmen', icon: 'takeaway', next: 'Kunde' },
  ];
  // chrome=0 mitnehmen: in der Geräteansicht bleibt die Übersicht im Rahmen ohne eigene Leiste.
  const OVERVIEW = `../annahme-uebersicht/index.html${params.get('chrome') === '0' ? '?chrome=0' : ''}`;
  const MAX_POSITIONS = 50; // MAX_ORDER_POSITIONS in create-order.ts
  const MAX_QUANTITY = 99; // MAX_POSITION_QUANTITY
  const MAX_DRAFTS = 3; // Segmented: höchstens 4 Optionen; mehr als drei Anrufe parallel führt niemand
  const ACK_SECONDS = 120; // ADR 0010

  // Thema wie in der Übersicht: Automatik folgt dem Gerät; gewählt wird es in den Einstellungen (Sirat
  // 2026-10-18), im Prototyp über die Explorations-Leiste. Die Wahl merkt sich nur dieser Browser.
  const THEME_KEY = 'fluvo-theme';
  const readTheme = () => {
    try {
      return localStorage.getItem(THEME_KEY) || 'auto';
    } catch {
      return 'auto';
    }
  };
  const applyTheme = (t) => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    if (t === 'auto') delete root.dataset.theme;
    else root.dataset.theme = t;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => root.classList.remove('theme-switching')),
    );
  };
  applyTheme(readTheme());

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;

  const itemById = (id) => M.items.find((i) => i.id === id);
  const typeOf = (key) => TYPES.find((t) => t.key === key);

  // Ein Entwurf je offener Eingabe. Erst „Anlegen“ (Schritt 2) ruft createOrder auf.
  let draftSeq = 0;
  const newDraft = (type) => ({
    id: `e${++draftSeq}`,
    type,
    step: 'items',
    q: '',
    cat: M.categories[0].id,
    lines: [],
    blocked: null, // zuletzt angetippter Artikel, der momentan aus ist
    // Felder wie CreateOrderDeliveryInput (contact_*, delivery_address, note, minutes/confirmed_minutes);
    // remember (FA-05 Weg B) fehlt im Backend noch.
    // Ort statt PLZ (Sirat 2026-10-18): place ist ein Gebiet aus der festen Liste (trägt PLZ und
    // Ortsteil für createOrder mit) oder 'other' mit otherPlace als Freitext für Orte außerhalb.
    cust: {
      phone: '',
      name: '',
      street: '',
      house: '',
      place: '',
      otherPlace: '',
      floor: '',
      note: '',
      remember: null,
      minutes: null,
      when: null, // 'minutes' | 'preorder'; ohne Wahl zählt whenOf
      pre: { date: TODAY_ISO, time: '' }, // Vorbestellung: Datum vorbelegt, Uhrzeit wählt die Annahme bewusst
    },
    sug: { open: false, active: -1 },
    psug: { open: false, active: -1 }, // Vorschläge gemerkter Kunden unter der Rufnummer
    known: null, // Id des übernommenen gemerkten Kunden
    warned: false, // „Anlegen“ mit leeren Feldern angetippt: Leeres nennen, nächster Tipp legt an
    serverError: null,
    total: null, // { cents, reason }: Gesamtpreis von Hand
    status: 'open', // 'created' nach createOrder
    orderNo: null,
    // Gewählte Kombis (ADR 0065 Punkt 6): { id, offerId, carried }; die Zeilen tragen die Gruppe in `combo`.
    combos: [],
    comboNotice: null, // { name, touched }: beim Ändern aufgelöste Kombi, bleibt sichtbar bis zum Speichern
    goneOffers: [], // Vorführung: Kombis, die der Inhaber inzwischen ausgeschaltet hat
  });
  const first = newDraft(
    TYPES.some((t) => t.key === params.get('type')) ? params.get('type') : 'delivery',
  );
  const S = {
    drafts: [first],
    active: first.id,
    sheet: null, // 'confirm' | 'ki' | 'empty' | 'line'
    lineId: null, // Position im Blatt „Extras und Notiz“
    group: null, // Gericht (itemId), dessen Stücke das Blatt gerade einzeln zeigt
    online: preset !== 'offline',
    closed: preset === 'geschlossen' || Boolean(PRE_STATES[preset]?.closed), // Restaurant hat gerade zu (FA-18)
    // Annahmestopp (FA-23): 'all' = gar nichts mehr, 'delivery' = keine Lieferung mehr
    stop: preset === 'stopp' ? 'all' : preset === 'stopplieferung' ? 'delivery' : null,
    toast: null,
    ki: null, // eingehende KI-Bestellung
    priceDraft: null, // { text, reason, other, error } solange „Gesamtpreis ändern“ offen ist
    extraQ: '', // Suchtext in den Extras des offenen Blatts
    extraOpen: false, // Extras-Liste aufgeklappt
    groupCombo: null, // Kombi-Gruppe der Stücke im Blatt „Extras und Notiz“ (null = ungebunden)
    comboSnap: null, // Stand dieser Stücke beim Öffnen, um eine Berührung beim Ändern zu erkennen
  };
  const D = () => S.drafts.find((d) => d.id === S.active);
  const type = () => typeOf(D().type);

  let lineSeq = 0;

  // Offene Eingaben bleiben erhalten, wenn man zur Übersicht geht oder die Seite per Zurück-Geste
  // verlässt (UX-Analyse 2026-10-18): gespeichert für diese Browser-Sitzung, nie still verworfen.
  // Im Produkt hält die App sie im Speicher bzw. offline in IndexedDB.
  const DRAFTS_KEY = 'fluvo-drafts';
  const keepDrafts = () => {
    if (AMEND) return;
    const open = S.drafts.filter(
      (d) => d.status === 'open' && (d.lines.length || d.cust.phone.trim() || d.cust.name.trim()),
    );
    try {
      if (open.length)
        sessionStorage.setItem(
          DRAFTS_KEY,
          JSON.stringify({ drafts: open, active: S.active, draftSeq, lineSeq }),
        );
      else sessionStorage.removeItem(DRAFTS_KEY);
    } catch {
      /* privater Modus: dann nur im Speicher */
    }
  };
  // Ohne Vorführ-Zustand: gemerkte Eingaben zurückholen; mit ?type=… kommt eine neue dazu.
  if (!params.get('state')) {
    let kept = null;
    try {
      kept = JSON.parse(sessionStorage.getItem(DRAFTS_KEY) ?? 'null');
    } catch {
      kept = null;
    }
    if (kept?.drafts?.length) {
      draftSeq = kept.draftSeq;
      lineSeq = kept.lineSeq;
      if (params.get('resume') === '1' || kept.drafts.length >= MAX_DRAFTS) {
        S.drafts = kept.drafts;
        S.active = kept.drafts.some((d) => d.id === kept.active) ? kept.active : kept.drafts[0].id;
      } else {
        first.id = `e${++draftSeq}`;
        S.drafts = [...kept.drafts, first];
        S.active = first.id;
      }
    }
  }
  // Nur echte Eingaben merken: nicht in Vorführ-Zuständen und nicht auf der Geräte-Bühne, die die
  // Seite nur in einem Rahmen zeigt (dort merkt sich der Rahmen selbst).
  const isStage = params.get('device') && params.get('chrome') !== '0';
  addEventListener('pagehide', () => {
    if (!params.get('state') && !isStage) keepDrafts();
  });
  // Gleicher Artikel in gleicher Größe ohne Extras und Notiz erhöht die Menge statt einer neuen Zeile.
  const addLine = (d, itemId, variant, { options = [], note = '', qty = 1, choice = {} } = {}) => {
    const plain = !options.length && !note && !(itemById(itemId).choices ?? []).length;
    // Ein Stück in einer Kombi zählt nie mit: es bleibt eine eigene Zeile mit Menge 1.
    const same =
      plain &&
      d.lines.find(
        (l) =>
          !l.combo &&
          l.itemId === itemId &&
          l.variant === variant &&
          !l.options.length &&
          !l.without.length &&
          !l.note,
      );
    if (same) {
      same.qty = Math.min(MAX_QUANTITY, same.qty + qty);
      return same;
    }
    // without: weggelassene Zutaten („ohne Champignons“), Ids aus item.base.
    const line = {
      id: `p${++lineSeq}`,
      itemId,
      variant,
      options,
      without: [],
      // Pflicht-Auswahl je Gruppe (ADR 0055): Gruppen-Id → Options-Id; fehlt eine, ist die Position offen.
      choice: { ...choice },
      note,
      qty,
    };
    d.lines.push(line);
    return line;
  };
  // Pflicht-Auswahl (ADR 0055): offen heißt, mindestens eine Gruppe des Gerichts ist ohne Wahl.
  const choiceGroups = (l) => itemById(l.itemId).choices ?? [];
  const openGroup = (l) => choiceGroups(l).find((g) => !l.choice?.[g.id]) ?? null;
  const chosenNames = (l) =>
    choiceGroups(l)
      .map((g) => g.options.find((o) => o.id === l.choice?.[g.id])?.name)
      .filter(Boolean);
  const choiceCents = (l) =>
    choiceGroups(l).reduce(
      (a, g) => a + (g.options.find((o) => o.id === l.choice?.[g.id])?.price ?? 0),
      0,
    );
  const openLine = (d) => d.lines.find((l) => openGroup(l)) ?? null;
  const openWhy = (d) => {
    const l = openLine(d);
    return l ? `Erst wählen: ${openGroup(l).name} bei ${itemById(l.itemId).name}.` : null;
  };
  const fillTicket = (d) => {
    addLine(d, 'i23a', 'groß', { options: ['kaese'] });
    addLine(d, 'i41', '', { note: 'ohne Zwiebeln' });
    addLine(d, 'i52', '', { qty: 2 });
  };

  // ---------- Ändern: offene Bestellung in den Zettel laden ----------
  // amendOrder ändert Positionen und Bestellart (beim Wechsel zu Lieferung mit Adresse). Kontakt, eine
  // reine Adressänderung, Notiz und Zeit kann es nicht: die stehen nur zum Lesen da (Backend fehlt).
  // Die Bestellung bleibt in ihrem Status; der Server legt eine neue Fassung an (ADR 0022).
  // Beim Ändern gilt die gespeicherte Zone der Bestellung (vom Server); neu gewählt wird nur, wenn sie nicht mehr
  // angeboten wird (ADR 0053). Dann der Name der alten Zone, solange keine gewählt ist.
  const zoneLost = (d) => (d.amend?.zoneToChoose && !d.cust.place ? d.amend.zoneToChoose : null);
  const ZONE_TO_CHOOSE = 'Bitte zuerst die Zone neu wählen.';
  const lineKey = (l) =>
    [l.itemId, l.variant, [...l.options].sort().join('+'), [...l.without].sort().join('+'), Object.values(l.choice ?? {}).sort().join('+'), l.note, l.qty, l.combo ?? ''].join('|');
  const amendSig = (d) =>
    `${d.type}#${d.lines.map(lineKey).sort().join(';')}#${d.type === 'delivery' ? addrOf(d) : ''}`;
  // Wechsel zu Lieferung braucht eine Adresse (AmendToDelivery); sonst genügt Schritt 1.
  const needsAddress = (d) => Boolean(d.amend) && d.type === 'delivery' && d.amend.origType !== 'delivery';
  // Adresse ändern (Sirat 2026-10-19, FA-11 3d): bei jeder Lieferung gibt es Schritt 2 „Adresse“. Eine
  // reine Adressänderung nimmt amendOrder noch nicht an (Backend fehlt); der Server rechnet dann Zone,
  // Liefergebühr und Mindestbestellwert neu.
  // Hat die Bestellung eine Adresslücke, gibt es den Schritt nicht: Nachgetragen wird nur im Detailblatt
  // der Übersicht, dort bleiben PLZ und Ort fest.
  const addressStep = (d) => Boolean(d.amend) && d.type === 'delivery' && !d.amend.origGap;
  const addrOf = (d) => [d.cust.street.trim(), d.cust.house.trim(), d.cust.place, d.cust.floor.trim()].join('|');
  const addrLabel = (d) =>
    `${d.cust.street.trim()} ${d.cust.house.trim()}, ${M.placeById(d.cust.place)?.name ?? ''}${d.cust.floor.trim() ? ` · ${d.cust.floor.trim()}` : ''}`;
  const addressChanged = (d) =>
    d.type === 'delivery' && d.amend.origType === 'delivery' && addrOf(d) !== d.amend.origAddr;
  if (AMEND) {
    const amendView = window.fluvoData.getView('normal');
    const o = [...amendView.open, ...amendView.later].find((x) => x.order_number === AMEND) ?? null;
    const d = newDraft(o ? o.order_type : 'delivery');
    if (o) {
      for (const i of o.items) {
        const id = `i${i.item_number}`;
        const it = itemById(id);
        if (!it) continue;
        addLine(d, id, i.variant_name_snapshot ?? '', {
          options: i.options_snapshot
            .map((x) => it.options.find((op) => op.name === x.name)?.id)
            .filter(Boolean),
          note: i.note ?? '',
          qty: i.quantity,
        });
      }
      const c = o.customer ?? {};
      Object.assign(d.cust, {
        phone: c.contact_phone ? window.fluvoPhone(c.contact_phone) : '',
        name: c.contact_name ?? '',
        street: c.street ?? '',
        house: c.house_number ?? '',
        // Die Zone der Bestellung, wenn sie noch angeboten wird. Zustand „Zone neu wählen“: sie wird es nicht mehr.
        place:
          c.postal_code && preset !== 'aendernzone' ? (M.placeById(o.delivery_zone_id)?.id ?? '') : '',
        floor: c.floor ?? '',
        note: c.note ?? '',
      });
    }
    // printed: Bon schon gedruckt (quittiert oder von Hand); eine unquittierte KI-Bestellung druckt erst
    // beim Quittieren, dann schon mit der neuen Fassung.
    d.amend = {
      no: AMEND,
      origType: o ? o.order_type : 'delivery',
      origTotal: o ? o.total_cents : 0,
      printed: o ? !o.needsAck : false,
      origGap: Boolean(o?.addressPending),
      status: o ? 'open' : 'rejected',
      newTotal: null,
      warning: false,
      reprint: null,
    };
    d.amend.zoneToChoose =
      d.type === 'delivery' && o?.customer?.postal_code && !d.cust.place
        ? (M.placeById(o.delivery_zone_id)?.name ?? 'der Bestellung')
        : null;
    d.amend.origAddr = addrOf(d);
    d.amend.origAddrLabel = addrLabel(d);
    d.amend.base = amendSig(d);
    if (preset === 'aendernmindest') d.lines = d.lines.filter((l) => l.itemId !== 'i14');
    if (['aenderndruck', 'aendernabgelehnt'].includes(preset)) addLine(d, 'i52', '');
    if (preset === 'aendernbon') addLine(d, 'i23', 'klein');
    if (preset === 'aendernadresse') {
      d.step = 'customer';
      Object.assign(d.cust, { street: 'Probestraße', house: '15', place: 'z3', floor: '' });
    }
    if (preset === 'aendernwechsel') {
      d.type = 'delivery';
      d.step = 'customer';
    }
    S.drafts = [d];
    S.active = d.id;
  }

  if (preset === 'suche') first.q = '23';
  if (['zettel', 'offline', 'ki', 'zwei'].includes(preset)) fillTicket(first);
  if (['zettel', 'zwei'].includes(preset)) first.cust.phone = '23125 201';
  // Blatt „Stücke“ beim Laden offen: geöffnet wird es unten, wenn openPieces definiert ist.
  let openAtStart = null;
  if (preset === 'teilen') {
    openAtStart = addLine(first, 'i23', 'klein', { qty: 5 }).id; // „5 × Margherita, jede anders“
    addLine(first, 'i52', '');
  }
  if (preset === 'ohne') {
    // „Eine Funghi ohne Champignons, dafür Zwiebeln“: Preis bleibt 8,00 €.
    const funghi = addLine(first, 'i23b', 'klein', { options: ['zwiebeln'] });
    funghi.without = ['champignons'];
    addLine(first, 'i52', '');
    openAtStart = funghi.id;
  }
  if (preset === 'wahl') {
    fillTicket(first);
    openAtStart = addLine(first, 'i9', '').id; // Pasta della Casa, Nudelsorte noch offen
  }
  if (preset === 'position') {
    fillTicket(first);
    openAtStart = first.lines[0].id; // 23a Pizza Salami, groß, mit Extra Käse
  }
  if (preset === 'aus') {
    addLine(first, 'i23', 'groß');
    first.q = 'cola';
    first.blocked = 'i12';
  }
  if (preset === 'zwei') {
    const second = newDraft('pickup');
    addLine(second, 'i44', '', { qty: 2 });
    S.drafts.push(second);
    S.active = second.id;
  }
  // Schritt 2 (Lieferung): Testdaten erfunden, Rufnummern aus 030 23125 xxx.
  if (
    [
      'kunde',
      'vorschlag',
      'fertig',
      'ohnenummer',
      'ohnestrasse',
      'ohneort',
      'ausserhalb',
      'mindest',
      'abgelehnt',
      'angelegt',
      'preis',
      'stopp',
      'zugriff',
    ].includes(preset)
  ) {
    first.type = 'delivery';
    first.step = 'customer';
    if (preset === 'mindest') addLine(first, 'i52', '', { qty: 2 });
    else fillTicket(first);
    const c = first.cust;
    const filled = {
      phone: '23125 017',
      name: 'Testkunde A',
      street: 'Musterstraße',
      house: '12',
      place: 'z1',
      floor: '2. OG',
      remember: 'ja',
    };
    if (['fertig', 'abgelehnt', 'angelegt', 'preis', 'stopp', 'zugriff'].includes(preset))
      Object.assign(c, filled);
    if (preset === 'stopp') S.sheet = 'empty';
    // Reklamation vom letzten Mal: der Kunde zahlt diesmal 20,00 € statt des Kartenpreises.
    if (preset === 'preis') first.total = { cents: 2000, reason: 'Reklamation' };
    if (preset === 'ohnenummer') {
      Object.assign(c, filled, { phone: '', house: '', remember: null });
      S.sheet = 'empty'; // so, wie es nach dem Tipp auf „Anlegen“ aussieht
    }
    if (preset === 'ohnestrasse') {
      Object.assign(c, filled, { street: '', house: '', floor: '', remember: 'nein' });
      S.sheet = 'empty';
    }
    if (preset === 'ohneort')
      Object.assign(c, filled, { street: '', house: '', floor: '', place: '' });
    if (preset === 'vorschlag') {
      Object.assign(c, { phone: filled.phone, name: filled.name, street: 'Mus' });
      first.sug.open = true;
    }
    if (preset === 'ausserhalb')
      Object.assign(c, {
        phone: '23125 024',
        name: 'Testkundin B',
        street: 'Testgasse',
        house: '4',
        place: 'other',
        otherPlace: 'Fernau',
      });
    if (preset === 'mindest')
      Object.assign(c, {
        phone: '23125 031',
        name: 'Testkunde C',
        street: 'Beispielweg',
        house: '3',
        place: 'z4',
        remember: 'nein',
      });
    if (preset === 'abgelehnt') addLine(first, 'i14', '');
  }

  // Rufnummer zuerst: der Anrufer nennt sie, die Liste zeigt gemerkte Kunden mit passender Nummer.
  if (preset === 'bekannt') {
    fillTicket(first);
    first.cust.phone = '23125 017';
    first.psug = { open: true, active: -1 };
  }
  // Schritt 2 Mitnehmen: Gast am Tresen, ohne Anruf (FA-05 1b).
  if (['mitnehmen', 'mitnehmenangelegt'].includes(preset)) {
    first.type = 'takeaway';
    first.step = 'customer';
    fillTicket(first);
    if (preset === 'mitnehmenangelegt')
      Object.assign(first.cust, { name: 'Testgast', minutes: 10 });
  }
  if (['geschlossen', 'stopplieferung'].includes(preset)) fillTicket(first);
  if (preset === 'gross') {
    // Vereinsfeier: 24 Artikel, mehr als die Schwelle des Restaurants (20).
    addLine(first, 'i23', 'groß', { qty: 12 });
    addLine(first, 'i23a', 'groß', { qty: 8 });
    addLine(first, 'i52', '', { qty: 4 });
  }
  // Schritt 2 Abholung: Rufnummer schon im Zettel, Name und Abholzeit kommen hier dazu.
  if (['abholung', 'abholungleer', 'abholungangelegt'].includes(preset)) {
    first.type = 'pickup';
    first.step = 'customer';
    fillTicket(first);
    first.cust.phone = '23125 044';
    if (preset === 'abholungangelegt')
      Object.assign(first.cust, { name: 'Testkundin D', remember: 'nein', minutes: 30 });
    if (preset === 'abholungleer') {
      first.cust.phone = '';
      S.sheet = 'empty'; // so, wie es nach dem Tipp auf „Anlegen“ aussieht
    }
  }

  // Zeitwahl mit Vorbestellung: Zettel und Kunde wie in den übrigen Schritt-2-Zuständen.
  const preState = PRE_STATES[preset];
  if (preState) {
    first.type = preState.type;
    first.step = 'customer';
    fillTicket(first);
    Object.assign(
      first.cust,
      preState.type === 'delivery'
        ? {
            phone: '23125 017',
            name: 'Testkunde A',
            street: 'Musterstraße',
            house: '12',
            place: 'z1',
            floor: '2. OG',
            remember: 'ja',
          }
        : preState.type === 'pickup'
          ? { phone: '23125 044', name: 'Testkundin D' }
          : { name: 'Testgast' },
    );
    first.cust.when = preState.when ?? 'preorder';
    first.cust.pre = { ...first.cust.pre, ...preState.pre };
  }

  // Wie Bestellung 0418 in der Übersicht (shared/data.js), gerade eingegangen.
  if (preset === 'ki')
    S.ki = {
      no: '0418',
      typeLabel: 'Lieferung',
      total: 2840,
      fee: 200,
      zone: 'Zone 1',
      left: 100,
      acked: false,
      name: 'Testkunde A',
      phone: '23125 017',
      address: 'Musterstraße 12',
      address2: 'Beispielstadt/Mitte · 2. OG',
      items: [
        ['1×', '23a Pizza Salami, groß', '+ Extra Käse', null, 1300],
        ['1×', '41 Döner Teller', null, 'ohne Zwiebeln', 990],
        ['1×', '52 Pommes', null, null, 350],
      ],
    };

  // Im Produkt kommen diese Beträge vom Server; der Prototyp rechnet sie mit derselben Regel vor
  // (Variantenpreis + Aufpreis je Extra für diese Größe, mal Menge).
  // Eine weggelassene Zutat gleicht mit dem Ausgleich, den der Inhaber je Gericht und Zutat festlegt,
  // hinzugefügte Extras aus (ADR 0049): „ohne Champignons, dafür Zwiebeln“ bleibt beim Preis, wenn beide gleich
  // viel wert sind. Nur Weglassen macht nicht billiger, der Ausgleich geht höchstens bis zum Wert der Extras.
  const extrasCents = (l) => {
    const it = itemById(l.itemId);
    return l.options.reduce((a, o) => a + it.options.find((x) => x.id === o).price[l.variant], 0);
  };
  const withoutCents = (l) => {
    const it = itemById(l.itemId);
    return l.without.reduce((a, w) => a + (it.base.find((b) => b.id === w)?.credit ?? 0), 0);
  };
  const creditCents = (l) => Math.min(extrasCents(l), withoutCents(l));
  const listCents = (itemId, variant) =>
    itemById(itemId).variants.find((v) => v.name === variant)?.price ?? 0;
  // Beispiel eines Tagespreises (ADR 0065): Im Produkt nennt der Server je Position Angebot, Angebotspreis und
  // Kartenpreis; der Prototyp hat dafür ein festes, erfundenes Angebot.
  const DAY_OFFER = { name: 'Pizzatag', price: 700, itemId: 'i24', variant: 'klein' };
  const offerOf = (itemId, variant) =>
    itemId === DAY_OFFER.itemId &&
    variant === DAY_OFFER.variant &&
    DAY_OFFER.price < listCents(itemId, variant)
      ? DAY_OFFER
      : null;
  const variantCents = (itemId, variant) =>
    offerOf(itemId, variant)?.price ?? listCents(itemId, variant);
  // Nebenzeile wie Extras und Notiz, als Text: beides Stückpreise, die Ersparnis rechnet niemand vor.
  const offerLine = (l) => {
    const offer = offerOf(l.itemId, l.variant);
    return offer === null
      ? ''
      : `<small>Angebot ${esc(offer.name)} · je ${M.euro(offer.price)} statt ${M.euro(listCents(l.itemId, l.variant))}</small>`;
  };
  const unitCents = (l) =>
    variantCents(l.itemId, l.variant) + choiceCents(l) + extrasCents(l) - creditCents(l);
  // Die Wahl steht nur mit ihrem Namen hinter Gericht und Größe, ohne „+“ (ADR 0055).
  const lineName = (l) => {
    const it = itemById(l.itemId);
    return [`${it.no} ${it.name}`, l.variant, ...chosenNames(l)].filter(Boolean).join(', ');
  };
  // ---------- Kombi (ADR 0065 Punkte 6–7, Nachtrag 2026-11-19) ----------
  // Im Produkt liefert die Vorschau des Servers die Vorschläge (combo_suggestions: Angebot, Stellen, needs_split,
  // Ersparnis) und die gewählten Gruppen (chosen_combos: Kombipreis, Anteile) oder die erste abgelehnte Wahl mit Code
  // (combo_*); dann rechnet sie die ganze Bestellung ohne Kombi. Der Prototyp spielt das mit zwei erfundenen Kombis und
  // einer einfachen Zuordnung nach. Die Seite zeigt nur, was der Server nennt; gewählt wird mit Angebot und Stellen.
  const isPizza = (l) => itemById(l.itemId).cat === 'pizza';
  const isDrink = (l) => itemById(l.itemId).cat === 'getraenke';
  const COMBOS = [
    {
      id: 'c-fam',
      name: 'Familienabend',
      price: 2050,
      days: [5, 6, 0],
      dayText: 'Fr, Sa und So',
      types: ['delivery', 'pickup'],
      parts: [
        // Inklusive Beläge über den Namen des Extras: je Pizza einer, die billigsten zuerst (Sirat 2026-11-19).
        {
          label: '2 Pizzen groß',
          count: 2,
          incl: 1,
          inclIds: ['champignons', 'peperoni', 'zwiebeln'],
          fits: (l) => isPizza(l) && l.variant === 'groß',
        },
        { label: 'Salat', count: 1, incl: 0, inclIds: [], fits: (l) => l.itemId === 'i53' },
        { label: 'Getränk', count: 1, incl: 0, inclIds: [], fits: isDrink },
      ],
    },
    {
      id: 'c-duo',
      name: 'Pizza & Getränk',
      price: 850,
      days: [0, 1, 2, 3, 4, 5, 6],
      dayText: 'jeden Tag',
      types: ['delivery', 'pickup', 'takeaway'],
      parts: [
        {
          label: 'Pizza klein',
          count: 1,
          incl: 0,
          inclIds: [],
          fits: (l) => isPizza(l) && l.variant === 'klein',
        },
        { label: 'Getränk', count: 1, incl: 0, inclIds: [], fits: isDrink },
      ],
    },
  ];
  const comboById = (id) => COMBOS.find((c) => c.id === id);
  const comboDesc = (c) => {
    const incl = c.parts.find((p) => p.incl > 0);
    return `${c.parts.map((p) => p.label).join(', ')}${incl ? ` · ${incl.incl} Belag je Pizza inklusive` : ''}`;
  };
  // Frühere Entwürfe dieser Browser-Sitzung kennen das Feld noch nicht.
  const combosOf = (d) => (d.combos ??= []);
  const groupOf = (d, l) => (l.combo ? (combosOf(d).find((g) => g.id === l.combo) ?? null) : null);
  const groupLines = (d, g) => d.lines.filter((l) => l.combo === g.id);
  let comboSeq = 0;
  // Geschäftstag der Bestellung (ADR 0065 Punkt 5): ohne Vorbestellung heute, sonst der gewählte Tag.
  const orderDay = (d) =>
    !d.amend && whenOf(d) === 'preorder' && pre(d).date ? pre(d).date : TODAY_ISO;
  const dayOk = (c, d) => c.days.includes(new Date(utcOf(orderDay(d))).getUTCDay());

  // Stücke (Menge 1) den Bestandteilen zuordnen; der Server ordnet so zu, dass der Gast am wenigsten zahlt.
  const assignParts = (c, lines) => {
    const left = [...lines];
    const out = [];
    for (const [part, p] of c.parts.entries())
      for (let k = 0; k < p.count; k++) {
        const at = left.findIndex((l) => p.fits(l));
        if (at < 0) return null;
        out.push({ line: left[at], part });
        left.splice(at, 1);
      }
    return left.length ? null : out;
  };
  const optionOf = (l, id) => itemById(l.itemId).options.find((o) => o.id === id);
  // Von den inklusiv-fähigen Belägen eines Stücks sind die billigsten bis zur inklusiven Zahl gratis.
  const freeToppings = (c, part, l) => {
    const p = c.parts[part];
    const eligible = l.options
      .filter((id) => p.inclIds.includes(id))
      .map((id) => optionOf(l, id))
      .sort(
        (a, b) =>
          a.price[l.variant] - b.price[l.variant] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      );
    return new Set(eligible.slice(0, p.incl).map((o) => o.id));
  };
  // Je Stück: Anteil am Kombipreis (Verteilung nach Kartenpreisen, Rest nach größtem Bruchteil) und was obendrauf
  // kommt (Wahl, bezahlte Beläge und Extras, minus Ausgleich) — wie share_cents und on_top_cents des Servers.
  const quoteGroup = (c, pieces) => {
    const rows = pieces.map(({ line, part }) => {
      const free = freeToppings(c, part, line);
      const paid = line.options
        .filter((id) => !free.has(id))
        .reduce((a, id) => a + optionOf(line, id).price[line.variant], 0);
      return {
        line,
        free,
        list: listCents(line.itemId, line.variant),
        onTop: choiceCents(line) + paid - Math.min(paid, withoutCents(line)),
      };
    });
    const listSum = rows.reduce((a, r) => a + r.list, 0);
    const exact = rows.map((r) => (listSum ? (c.price * r.list) / listSum : 0));
    const share = exact.map(Math.floor);
    let rest = c.price - share.reduce((a, x) => a + x, 0);
    for (const i of exact.map((_, i) => i).sort((a, b) => (exact[b] % 1) - (exact[a] % 1) || a - b)) {
      if (rest <= 0) break;
      share[i] += 1;
      rest -= 1;
    }
    rows.forEach((r, i) => (r.share = share[i]));
    return { rows, listSum, total: c.price + rows.reduce((a, r) => a + r.onTop, 0) };
  };
  // Urteil je gewählter Gruppe, wie der Server es nennt. Eine übernommene Gruppe (Ändern) ist eingefroren.
  const groupVerdict = (d, g) => {
    const c = comboById(g.offerId);
    const pieces = assignParts(c, groupLines(d, g));
    if (g.carried && pieces) return { ok: true, q: quoteGroup(c, pieces) };
    const error =
      (d.goneOffers ?? []).includes(c.id)
        ? 'combo_not_found'
        : !c.types.includes(d.type)
          ? 'combo_wrong_order_type'
          : !dayOk(c, d)
            ? 'combo_not_valid_today'
            : !pieces
              ? 'combo_mismatch'
              : null;
    if (error) return { ok: false, error };
    const q = quoteGroup(c, pieces);
    return q.listSum > c.price ? { ok: true, q } : { ok: false, error: 'combo_not_cheaper' };
  };
  // Lehnt der Server eine Wahl ab, nennt er die erste und rechnet die ganze Bestellung ohne Kombi.
  const comboStates = (d) => {
    const verdicts = new Map(combosOf(d).map((g) => [g.id, groupVerdict(d, g)]));
    const rejected = combosOf(d).find((g) => !verdicts.get(g.id).ok) ?? null;
    return { verdicts, rejected };
  };
  const pieceRow = (d, l, st = comboStates(d)) =>
    l.combo && !st.rejected
      ? (st.verdicts.get(l.combo)?.q.rows.find((r) => r.line === l) ?? null)
      : null;
  // Stückpreis, wie er auf dem Zettel steht: in einer gültigen Kombi Anteil plus Aufpreise, sonst nach Karte.
  const shownUnit = (d, l, st) => {
    const r = pieceRow(d, l, st);
    return r ? r.share + r.onTop : unitCents(l);
  };

  // Vorschläge wie combo_suggestions: nur aus ungebundenen Stücken, nur was am Tag und für die Bestellart gilt und
  // spart; eine Position mit Menge über 1 gibt Stücke an mehrere Vorschläge ab (needs_split). Der größte zuerst.
  const suggestions = (d) => {
    if (d.status === 'created' || !d.lines.length) return [];
    const free = new Map(d.lines.filter((l) => !l.combo).map((l) => [l.id, l.qty]));
    const usable = (l) => !l.combo && !openGroup(l) && itemById(l.itemId).available;
    const out = [];
    for (const c of COMBOS) {
      if (!c.types.includes(d.type) || !dayOk(c, d) || (d.goneOffers ?? []).includes(c.id)) continue;
      const need = c.parts.reduce((a, p) => a + p.count, 0);
      for (;;) {
        const used = new Map();
        const pieces = [];
        for (const [part, p] of c.parts.entries())
          for (let k = 0; k < p.count; k++) {
            const cands = d.lines.filter(
              (l) => usable(l) && p.fits(l) && free.get(l.id) - (used.get(l.id) ?? 0) > 0,
            );
            // Erst Positionen mit Menge 1, damit möglichst wenig aufgeteilt wird.
            const line = cands.find((l) => l.qty === 1) ?? cands[0];
            if (!line) break;
            used.set(line.id, (used.get(line.id) ?? 0) + 1);
            pieces.push({ line, part });
          }
        if (pieces.length !== need) break;
        const q = quoteGroup(c, pieces);
        const regular = pieces.reduce((a, { line }) => a + unitCents(line), 0);
        if (q.listSum <= c.price || regular <= q.total) break;
        for (const [id, n] of used) free.set(id, free.get(id) - n);
        out.push({ offer: c, used, saving: regular - q.total });
      }
    }
    return out.sort((a, b) => b.saving - a.saving);
  };
  // „2 von 4 Margherita“ (Sirat 2026-11-20): nur Positionen, die mehr Stücke haben, als die Kombi nimmt.
  const splitText = (d, s) =>
    [...s.used]
      .map(([id, n]) => [d.lines.find((l) => l.id === id), n])
      .filter(([l, n]) => l.qty > n)
      .map(([l, n]) => `${n} von ${l.qty} ${itemById(l.itemId).name.replace(/^Pizza /, '')}`)
      .join(', ');
  // „Wählen“ teilt eine Position mit Menge über 1 auf: die Stücke der Kombi werden eigene Zeilen mit Menge 1.
  const pickCombo = (d, s) => {
    let gid;
    do gid = `g${++comboSeq}`;
    while (S.drafts.some((x) => combosOf(x).some((g) => g.id === gid)));
    for (const [id, n] of s.used) {
      const l = d.lines.find((x) => x.id === id);
      if (l.qty === n && n === 1) {
        l.combo = gid;
        continue;
      }
      const copies = Array.from({ length: n }, () => ({
        ...l,
        id: `p${++lineSeq}`,
        qty: 1,
        options: [...l.options],
        without: [...l.without],
        choice: { ...l.choice },
        combo: gid,
      }));
      const at = d.lines.indexOf(l);
      l.qty -= n;
      if (l.qty) d.lines.splice(at + 1, 0, ...copies);
      else d.lines.splice(at, 1, ...copies);
    }
    combosOf(d).push({ id: gid, offerId: s.offer.id, carried: false });
    d.comboNotice = null;
    return gid;
  };
  // Gleiche ungebundene Zeilen wieder zusammenlegen, nachdem eine Kombi gelöst ist.
  const mergeTwins = (d) => {
    const kept = [];
    d.lines = d.lines.filter((l) => {
      if (l.combo) return true;
      const twin = kept.find((k) => sameLine(k, l));
      if (!twin) {
        kept.push(l);
        return true;
      }
      twin.qty = Math.min(MAX_QUANTITY, twin.qty + l.qty);
      return false;
    });
  };
  // Lösen: die Teile rechnen wieder nach Karte. Beim Ändern bleibt sichtbar, dass die Kombi weg ist (Sirat 2026-11-20).
  const releaseCombo = (d, gid, { touched = false } = {}) => {
    const g = combosOf(d).find((x) => x.id === gid);
    for (const l of d.lines) if (l.combo === gid) l.combo = null;
    d.combos = combosOf(d).filter((x) => x !== g);
    mergeTwins(d);
    const { name } = comboById(g.offerId);
    d.comboNotice = d.amend ? { name, touched } : null;
    return name;
  };
  // Text je Ablehnung (ComboChoiceError), an der Gruppe: was los ist und was zu tun ist. Codes ohne eigenen Text
  // (combo_not_allowed, combo_position_unknown, combo_position_conflict) entstehen aus dieser Oberfläche nicht.
  const COMBO_WHY = {
    combo_not_found: () =>
      'Diese Kombi gibt es nicht mehr (ausgeschaltet oder entfernt). Kombi lösen, dann gelten die Kartenpreise.',
    combo_not_valid_today: (d, c) =>
      `Gilt nicht am ${dayInfo(orderDay(d)).short}, nur ${c.dayText}. Anderen Tag wählen oder Kombi lösen.`,
    combo_wrong_order_type: (d) =>
      `Gilt nicht für ${typeOf(d.type).label}. Bestellart ändern oder Kombi lösen.`,
    combo_mismatch: () =>
      'Die Teile passen nicht mehr zur Kombi, etwa nach einer anderen Größe. Zurückändern oder Kombi lösen.',
    combo_not_cheaper: () =>
      'Der Kombipreis liegt nicht unter dem Kartenpreis der Teile. Kombi lösen; der Inhaber prüft die Kombi.',
    combo_position_not_single: () =>
      'Eine Position hat mehr als ein Stück. Kombi lösen und neu wählen, dann wird aufgeteilt.',
    combo_position_carried: () =>
      'Übernommene Positionen gehen nicht in eine neue Kombi. Kombi lösen und neu wählen.',
    combo_over_limit: () => 'Die Teile sind zusammen zu teuer für eine Bestellung. Kombi lösen.',
  };
  const comboWhy = (d, g, code) =>
    (COMBO_WHY[code] ?? (() => 'Die Kombi lässt sich so nicht wählen. Kombi lösen und neu wählen.'))(
      d,
      comboById(g.offerId),
    );
  // Mit abgelehnter Wahl legt createOrder nichts an: „Anlegen“ und „Speichern“ nennen den Grund.
  const comboBlock = (d) => {
    const { rejected } = comboStates(d);
    return rejected
      ? `Kombi ${comboById(rejected.offerId).name} gilt so nicht: anpassen oder „Kombi lösen“.`
      : null;
  };

  const totals = (d = D()) => {
    const st = comboStates(d);
    return {
      count: d.lines.reduce((a, l) => a + l.qty, 0),
      subtotal: d.lines.reduce((a, l) => a + l.qty * shownUnit(d, l, st), 0),
    };
  };
  // Gesamtpreis von Hand (Sirat 2026-10-18, Backend fehlt): d.total = { cents, reason } ersetzt den
  // Endbetrag, den der Kunde zahlt (Warenwert plus Liefergebühr). Die Positionen bleiben zum Kartenpreis.
  const feeOf = (d) => {
    const t = terms(d);
    return d.type === 'delivery' && t.state === 'zone' ? t.zone.fee : 0;
  };
  const listTotal = (d) => totals(d).subtotal + feeOf(d);

  // Die fette Summenzeile ist selbst der Weg zur Preisänderung (Sirat 2026-10-18): antippen öffnet
  // „Gesamtpreis ändern“. Der Stift zeigt, dass sie antippbar ist.
  // Im Betreiber-Zugriff gesperrt: Die Zeile bleibt lesbar und antippbar, der Grund steht direkt darunter.
  const totalRow = (d, label, cents) =>
    d.lines.length && !d.amend
      ? `<button type="button" class="sum__tap" data-act="total-open" data-focus-key="total-open"${A.lock('total-lock')}><span class="total">${label}</span><span class="total sum__amount">${M.euro(cents)}${I('pencil')}</span><span class="visually-hidden">, Gesamtpreis ändern</span></button>${A.line('total-lock')}`
      : `<span class="total">${label}</span><span class="total">${M.euro(cents)}</span>`;
  const changedHint = (d) =>
    d.total
      ? `<span class="sum__hint sum__changed">Gesamtpreis geändert (${esc(d.total.reason)}), statt ${M.euro(listTotal(d))}</span>`
      : '';
  // Ohne Liefergebühr: Warenwert ist die fette Zeile; mit geändertem Preis kommt „Summe“ darunter.
  const goodsRows = (d, subtotal) =>
    d.total
      ? `<span>Warenwert</span><span>${M.euro(subtotal)}</span>${totalRow(d, 'Summe', d.total.cents)}`
      : totalRow(d, 'Warenwert', subtotal);
  const articles = (n) => (n === 1 ? '1 Artikel' : `${n} Artikel`);

  // Liefergebiet über den gewählten Ort (PLZ + Ortsteil dahinter, wie resolveDeliveryZone); im Produkt
  // fragt die Seite den Server (Lücke: kein Vorab-Endpunkt, createOrder prüft erst beim Anlegen).
  const terms = (d) => {
    const { place } = d.cust;
    if (!place) return { state: 'unknown' };
    if (place === 'other') return { state: 'outside' };
    return { state: 'zone', zone: M.placeById(place).zone };
  };
  // Vorausgewählt ist immer der Wert der Zone; eine Umstellung gilt nur für diese Bestellung (FA-05).
  const PLACE_MISSING = 'Erst die Zone wählen: Liefergebühr und Lieferzeit hängen daran.';
  const minutesOf = (d) => {
    if (d.type !== 'delivery') return d.cust.minutes ?? M.settings.pickupDefault;
    const t = terms(d);
    return d.cust.minutes ?? (t.state === 'zone' ? t.zone.minutes : null);
  };
  // Keine harten Pflichtfelder (Sirat 2026-10-18): Leeres wird beim ersten Tipp auf „Anlegen“ genannt,
  // der zweite legt trotzdem an, auch ohne Straße und Hausnummer (F12). Hart bleibt, was keine bloße
  // Feldangabe ist: kein Artikel, Artikel aus, kein Ort (Zone, Gebühr und Summe hängen daran, Regel 5),
  // außerhalb, unter Mindestwert, offline.
  const EMPTY_TEXT = {
    phone: ['Rufnummer', 'Rufnummer leer.'],
    name: ['Name', 'Name leer.'],
    street: ['Straße', 'Straße leer.'],
    house: ['Hausnummer', 'Hausnummer leer.'],
    remember: ['„Adresse merken?“', 'Nicht gefragt: wird nicht gemerkt.'],
  };
  const empties = (d) => {
    const c = d.cust;
    if (d.type === 'takeaway') return [];
    const keys = d.type === 'pickup' ? ['phone', 'name'] : ['phone', 'name', 'street', 'house'];
    const m = keys.filter((k) => !c[k].trim());
    // Ohne Straße gibt es nichts zu merken (Sirat 2026-11-04): Die Frage entfällt, auch im Blatt.
    if (d.type === 'delivery' && c.street.trim() && c.remember === null) m.push('remember');
    return m;
  };
  const blockReason = (d) => {
    if (!S.online) return 'Offline: diese Bestellung auf Papier aufnehmen.';
    const timeWhy = timeBlock(d);
    if (timeWhy) return timeWhy;
    if (!d.lines.length) return 'Noch kein Artikel auf dem Zettel.';
    if (openWhy(d)) return openWhy(d);
    if (comboBlock(d)) return comboBlock(d);
    const t = terms(d);
    if (d.type === 'delivery' && t.state === 'unknown') return PLACE_MISSING;
    if (t.state === 'outside') return 'Außerhalb des Liefergebiets.';
    const off = d.lines.find((l) => !itemById(l.itemId).available);
    if (off) return `${itemById(off.itemId).name} ist inzwischen aus. Entfernen oder ersetzen.`;
    if (t.state === 'zone' && totals(d).subtotal < t.zone.min)
      return `Unter dem Mindestbestellwert von ${M.euro(t.zone.min)}.`;
    return null;
  };
  const stopApplies = (d) => S.stop === 'all' || (S.stop === 'delivery' && d.type === 'delivery');
  const STOP_TEXT = {
    all: 'Annahmestopp „gar nichts mehr“ ist aktiv. Anlegen wird protokolliert (wer, wann, welche Bestellung).',
    delivery:
      'Annahmestopp „keine Lieferung mehr“ ist aktiv. Lieferung trotzdem anlegen wird protokolliert; Abholung geht normal.',
  };
  const bigNote = (d) => {
    const n = totals(d).count;
    return n > M.settings.largeOrderThreshold
      ? `<p class="ticket__big">${I('alert')}<span><b>Großbestellung:</b> ${n} Artikel, mehr als ${M.settings.largeOrderThreshold}. Nur ein Hinweis, anlegen geht. ${gapTag('Schwelle large_order_threshold je Restaurant fehlt im Backend (FA-05, FA-20).')}</span></p>`
      : '';
  };
  const GAPS = {
    outside:
      'Ausnahme „trotzdem liefern“ fehlt im Backend (Q48): Liefergebühr von Hand, Zeit aus dem Raster, Protokolleintrag.',
    minimum:
      'Ausnahme „unter Mindestbestellwert“ fehlt im Backend: createOrder lehnt ab, ein Eingang mit Protokolleintrag ist noch nicht gebaut.',
  };
  const gapTag = (text) => `<span class="gap" title="${esc(text)}">Backend fehlt</span>`;

  // Im Prototyp nachgespielt: createOrder liefert ok mit Bestellnummer oder einen Fehlercode.
  let nextNo = 419;
  const createOrder = (d, { reject } = {}) => {
    if (reject) {
      itemById(reject).available = false; // die Karte hat sich inzwischen geändert
      d.serverError = 'item_unavailable';
      return false;
    }
    d.serverError = null;
    d.status = 'created';
    d.orderNo = String(nextNo++).padStart(4, '0');
    return true;
  };

  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; // taste-skill-ignore: Restzeit

  // ---------- Markup ----------

  const draftLabel = (d) => {
    if (d.status === 'created') return `${d.orderNo} · angelegt`;
    // Mit Rufnummer zeigt der Reiter ihre letzten Ziffern: bei zwei Anrufen findet man so den richtigen.
    const digits = d.cust.phone.replace(/\D/g, '');
    if (digits.length >= 3) return `${typeOf(d.type).label} · …${digits.slice(-3)}`;
    const { count } = totals(d);
    return `${typeOf(d.type).label} · ${count ? articles(count) : 'leer'}`;
  };

  const header = () => {
    const full = S.drafts.length >= MAX_DRAFTS;
    if (D().amend)
      return `
      <button type="button" class="btn top__back" data-act="overview" data-focus-key="overview">${I('chevron', 'icon icon--back')}<span class="top__label">Übersicht</span></button>
      <div class="brand">${LOGO}<span class="brand__word">flovu</span><span class="visually-hidden">, Annahme</span></div>
      <h1 class="top__title">${I('pencil')}Bestellung ${esc(D().amend.no)} ändern</h1>`;
    return `
      <button type="button" class="btn top__back" data-act="overview" data-focus-key="overview">${I('chevron', 'icon icon--back')}<span class="top__label">Übersicht</span></button>
      ${window.fluvoBrand(LOGO, 'Annahme')}
      <h1 class="visually-hidden">Neue Bestellung</h1>
      <div class="drafts">
        <div class="seg seg--drafts" role="group" aria-label="Offene Eingaben">${S.drafts
          .map(
            (d) =>
              `<button type="button" class="btn" id="draft-${d.id}" aria-pressed="${d.id === S.active}" data-act="draft" data-draft="${d.id}" data-focus-key="draft-${d.id}">${I(typeOf(d.type).icon)}${esc(draftLabel(d))}</button>`,
          )
          .join('')}</div>
        <button type="button" class="btn" data-act="newdraft" data-focus-key="newdraft"${full ? ' aria-disabled="true"' : ''}>${I('plus')}<span class="top__label">Neue Bestellung</span></button>
      </div>`;
  };

  const notes = () => {
    const out = [];
    if (!S.online)
      out.push(
        `<div class="note note--error" role="alert">${I('offline')}<div><b>Keine Verbindung</b><span>Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt zum Abschreiben stehen.</span></div></div>`,
      );
    if (S.closed)
      out.push(
        `<div class="note note--warning" role="status">${I('clock')}<div><b>Geschlossen</b><span>Öffnet heute um ${M.settings.opensAt}. Bis dahin geht nur eine Vorbestellung. ${gapTag('createOrder prüft die Öffnungszeit heute nur bei Lieferung (resolveDeliveryTerms); Abholung und Mitnehmen gehen durch.')}</span></div></div>`,
      );
    if (S.stop)
      out.push(
        `<div class="note note--warning" role="status">${I('alert')}<div><b>Annahmestopp: ${S.stop === 'all' ? 'gar nichts mehr' : 'keine Lieferung mehr'}</b><span>${S.stop === 'all' ? 'Die KI sagt ab. Von Hand geht es trotzdem, wird aber protokolliert.' : 'Abholung und Mitnehmen laufen normal. Lieferung von Hand geht trotzdem, wird aber protokolliert.'} ${gapTag('Annahmestopp und das protokollierte Übersteuern fehlen im Backend (FA-23, FA-05 1d).')}</span></div></div>`,
      );
    if (D().amend?.status === 'rejected')
      out.push(
        `<div class="note note--error" role="alert">${I('error')}<div><b>Nicht gespeichert: Bestellung ${esc(D().amend.no)} ist nicht mehr offen</b><span>Inzwischen geliefert, abgeholt oder storniert. Es wurde nichts geändert.</span></div><div class="note__acts"><button type="button" class="btn" data-act="discard" data-focus-key="rejected-back">Zur Übersicht</button></div></div>`,
      );
    // createOrder nennt nur den Code, nicht den Artikel; die Seite liest die Karte neu und markiert ihn.
    if (D().serverError === 'item_unavailable')
      out.push(
        `<div class="note note--error" role="alert">${I('error')}<div><b>Nicht angelegt: ein Artikel ist inzwischen aus</b><span>Auf dem Zettel markiert. Entfernen oder ersetzen, dann erneut anlegen.</span></div></div>`,
      );
    // Live-Meldung wie in der App (ADR 0076). Der Balken unten (`ki`) quittiert dagegen direkt; ihn gibt es nur hier.
    const live = window.fluvoLiveNotes({ ...window.fluvoLiveStates[preset], amend: Boolean(D().amend) });
    return live + (out.length ? `<div class="notes">${out.join('')}</div>` : '');
  };

  const entryTop = () => `
    <div class="seg seg--type" role="group" aria-label="Bestellart">${TYPES.map(
      (t) =>
        // Ohne Symbol: das steht schon im Reiter der Eingabe, und so passen Bestellart und Schritte in eine Zeile.
        `<button type="button" class="btn" data-act="type" data-type="${t.key}" data-focus-key="type-${t.key}" aria-pressed="${D().type === t.key}">${t.label}</button>`,
    ).join('')}</div>
    ${
      D().amend && !addressStep(D())
        ? ''
        : `<div class="seg seg--steps" role="tablist" aria-label="Schritte">${[
      ['items', '1', 'Artikel'],
      ['customer', '2', D().amend ? 'Adresse' : type().next],
    ]
      .map(
        ([k, n, l]) =>
          `<button type="button" class="btn" role="tab" id="tab-${k}" aria-controls="panel-${k}" aria-selected="${D().step === k}" tabindex="${D().step === k ? 0 : -1}" data-act="step" data-step="${k}" data-focus-key="tab-${k}"><span class="step__no">${n}</span> ${esc(l)}</button>`,
      )
      .join('')}</div>`
    }`;

  // Ein Knopf je Größe; der sichtbare Text steht zusammenhängend im zugänglichen Namen (WCAG 2.5.3).
  const addButton = (it, v) => `
    <button type="button" class="btn" data-act="add" data-item="${it.id}" data-variant="${esc(v.name)}" data-focus-key="add-${it.id}-${esc(v.name)}"${it.available ? '' : ' aria-disabled="true"'}><span class="visually-hidden">${esc(it.name)}, </span>${I('plus')}${v.name ? `${esc(v.name)} ` : ''}${M.euro(v.price)}<span class="visually-hidden">${it.available ? ' aufnehmen' : ', momentan aus'}</span></button>`;

  // „Momentan aus“ angetippt: Grund als Text, und aus der Suche heraus ein Weg zu den Alternativen
  // derselben Kategorie (FA-05 2a: die Annahme wählt eine Alternative).
  const blockedHint = (it) => {
    if (D().blocked !== it.id) return '';
    const cat = M.categories.find((c) => c.id === it.cat);
    return `<p class="blocked item__blocked">${esc(it.name)} ist momentan aus. Eine Alternative anbieten.</p>${
      D().q.trim()
        ? `<button type="button" class="btn item__alt" data-act="showcat" data-cat="${cat.id}" data-focus-key="alt-${it.id}">${esc(cat.name)} zeigen</button>`
        : ''
    }`;
  };

  const itemRow = (it) => `
    <li class="item${it.available ? '' : ' item--off'}">
      <span class="item__no">${esc(it.no)}</span>
      <span class="item__name">${esc(it.name)}${it.available ? '' : '<span class="item__state">momentan aus</span>'}</span>
      <span class="item__acts">${it.variants.map((v) => addButton(it, v)).join('')}</span>
      ${blockedHint(it)}
    </li>`;

  const results = () => {
    const q = D().q.trim();
    if (q) {
      const hits = M.search(q);
      const head = hits.length
        ? `${hits.length === 1 ? '1 Treffer' : `${hits.length} Treffer`} für „${esc(q)}“`
        : `Kein Artikel zu „${esc(q)}“. Nummer prüfen oder den Namen tippen.`;
      return `<p class="results__head">${head}</p>${hits.length ? `<ul class="items" aria-label="Treffer">${hits.map(itemRow).join('')}</ul>` : ''}`;
    }
    const cat = M.categories.find((c) => c.id === D().cat);
    return `
      <div class="chips" role="group" aria-label="Kategorie">${M.categories
        .map(
          (c) =>
            `<button type="button" class="btn" data-act="cat" data-cat="${c.id}" data-focus-key="cat-${c.id}" aria-pressed="${c.id === D().cat}">${esc(c.name)}</button>`,
        )
        .join('')}</div>
      <ul class="items" aria-label="${esc(cat.name)}">${M.items
        .filter((i) => i.cat === D().cat)
        .map(itemRow)
        .join('')}</ul>`;
  };

  const cartLine = (l) => {
    const it = itemById(l.itemId);
    const name = lineName(l);
    // Weggelassenes vor den Extras, als „− Champignons, + Zwiebeln“ (Sirat 2026-10-18: Minus statt „ohne“).
    const extras = [
      ...l.without.map((w) => `− ${it.base.find((b) => b.id === w).name}`),
      ...l.options.map((o) => `+ ${it.options.find((x) => x.id === o).name}`),
    ].join(', ');
    return `
      <li class="cart__line">
        <div class="qty" role="group" aria-label="Menge ${esc(name)}">
          <button type="button" class="btn" data-act="dec" data-line="${l.id}" data-focus-key="dec-${l.id}">${l.qty === 1 ? `${I('trash')}<span class="visually-hidden">Entfernen</span>` : `${I('minus')}<span class="visually-hidden">Eins weniger</span>`}</button>
          <span class="qty__n">${l.qty}</span>
          <button type="button" class="btn" data-act="inc" data-line="${l.id}" data-focus-key="inc-${l.id}">${I('plus')}<span class="visually-hidden">Eins mehr</span></button>
        </div>
        <button type="button" class="cart__what" data-act="edit" data-line="${l.id}" data-focus-key="edit-${l.id}">
          <span class="cart__name">${esc(name)}</span>
          ${it.available ? '' : '<small class="cart__off">momentan aus</small>'}
          ${openGroup(l) ? `<small class="cart__off">${esc(openGroup(l).name)} wählen</small>` : ''}
          ${offerLine(l)}
          ${extras ? `<small>${esc(extras)}</small>` : ''}
          ${l.note ? `<small class="itemnote">Notiz: ${esc(l.note)}</small>` : ''}
          <span class="visually-hidden">: Extras und Notiz</span>
        </button>
        <span class="cart__sum">${M.euro(l.qty * unitCents(l))}</span>
      </li>`;
  };

  // Gewählte Kombi als Block an der Stelle ihres ersten Teils (wie auf dem Bon): Name und Kombipreis, darunter die
  // Teile mit dem, was obendrauf kommt, und inklusive Belägen als „(inkl.)“. Teile antippen öffnet „Extras und
  // Notiz“; Menge und Entfernen gibt es nur über „Kombi lösen“, weil jedes Teil genau ein Stück ist.
  // „(inkl.)“ liest ein Vorleser als Abkürzung; er hört „inklusive“.
  const INKL = ' <span aria-hidden="true">(inkl.)</span><span class="visually-hidden">(inklusive)</span>';
  const comboPart = (d, l, row) => {
    const it = itemById(l.itemId);
    const extras = [
      ...l.without.map((w) => esc(`− ${it.base.find((b) => b.id === w).name}`)),
      ...l.options.map((o) => `${esc(`+ ${optionOf(l, o).name}`)}${row?.free.has(o) ? INKL : ''}`),
    ].join(', ');
    return `
      <li class="combo__part">
        <button type="button" class="cart__what" data-act="edit" data-line="${l.id}" data-focus-key="edit-${l.id}">
          <span class="cart__name">${esc(lineName(l))}</span>
          ${it.available ? '' : '<small class="cart__off">momentan aus</small>'}
          ${extras ? `<small>${extras}</small>` : ''}
          ${l.note ? `<small class="itemnote">Notiz: ${esc(l.note)}</small>` : ''}
          <span class="visually-hidden">: Extras und Notiz</span>
        </button>
        <span class="cart__sum">${row ? (row.onTop ? `+${M.euro(row.onTop)}` : '<span class="visually-hidden">im Kombipreis</span>') : M.euro(unitCents(l))}</span>
      </li>`;
  };
  const comboGroup = (d, g, st) => {
    const c = comboById(g.offerId);
    const applied = !st.rejected;
    const own = st.rejected === g;
    const v = st.verdicts.get(g.id);
    const rows = applied ? v.q.rows : [];
    return `
      <li class="cart__combo">
        <div class="combo${applied ? '' : ' combo--off'}" role="group" aria-labelledby="combo-${g.id}"${own ? ` aria-describedby="combo-why-${g.id}"` : ''}>
          <div class="combo__head">
            <h3 class="combo__name" id="combo-${g.id}"><span class="combo__word">Kombi</span> ${esc(c.name)}</h3>
            <span class="combo__price">${applied ? M.euro(c.price) : 'gilt nicht'}</span>
          </div>
          <p class="combo__desc">${esc(comboDesc(c))}${g.carried ? ' · übernommen, Preise wie bestellt' : ''}</p>
          <ul class="combo__parts" aria-label="Teile der Kombi ${esc(c.name)}">${groupLines(d, g)
            .map((l) => comboPart(d, l, rows.find((r) => r.line === l) ?? null))
            .join('')}</ul>
          ${
            own
              ? `<p class="blocked" id="combo-why-${g.id}">${esc(comboWhy(d, g, v.error))}</p>`
              : applied
                ? ''
                : '<p class="combo__wait">Gerade nach Karte gerechnet: erst die andere Kombi klären.</p>'
          }
          <button type="button" class="btn" data-act="combo-release" data-combo="${g.id}" data-focus-key="combo-release-${g.id}"${own ? ` aria-describedby="combo-why-${g.id}"` : ''}>Kombi lösen<span class="visually-hidden">: ${esc(c.name)}</span></button>
        </div>
      </li>`;
  };
  const cartLines = (d) => {
    const st = comboStates(d);
    const seen = new Set();
    return d.lines
      .map((l) => {
        if (!l.combo) return cartLine(l);
        if (seen.has(l.combo)) return '';
        seen.add(l.combo);
        return comboGroup(d, groupOf(d, l), st);
      })
      .join('');
  };
  // Vorschlag als ruhige Hinweiszeile direkt über der Summe, ohne Ton und ohne Unterbrechung; mehrere aufklappbar,
  // der größte oben (Sirat 2026-11-20). Die Ersparnis nennt der Server (saving_cents).
  // Schlüssel je Angebot und Vorkommen („c-fam“, „c-fam-2“): Nach „Lösen“ landet der Fokus auf dem „Wählen“ derselben
  // Kombi, nicht auf dem, was zufällig an erster Stelle steht.
  const suggestionKeys = (list) => {
    const seen = new Map();
    return list.map((s) => {
      const n = (seen.get(s.offer.id) ?? 0) + 1;
      seen.set(s.offer.id, n);
      return { key: n === 1 ? s.offer.id : `${s.offer.id}-${n}`, again: n > 1 };
    });
  };
  // Kurz nach „Wählen“ nimmt die Zeile keinen zweiten Tipp an: Sonst wählte ein Doppel-Tipp den nächsten Vorschlag,
  // der an dieselbe Stelle rückt.
  const COMBO_PICK_PAUSE_MS = 700;
  let comboBusyUntil = 0;
  const comboHint = (d) => {
    const list = suggestions(d);
    if (!list.length) return '';
    const keys = suggestionKeys(list);
    const busy = Date.now() < comboBusyUntil;
    const row = (s, i) => {
      const split = splitText(d, s);
      const again = keys[i].again ? ' noch einmal' : '';
      return `<div class="combo-hint__row">
          <p class="combo-hint__text"><b>Kombi ${esc(s.offer.name)} passt${again}</b> · spart ${M.euro(s.saving)}${split ? `<small>Teilt auf: ${esc(split)} in der Kombi</small>` : ''}</p>
          <button type="button" class="btn" data-act="combo-pick" data-sug="${i}" data-focus-key="combo-pick-${keys[i].key}"${busy ? ' aria-disabled="true"' : ''}>Wählen<span class="visually-hidden">: Kombi ${esc(s.offer.name)}${again}</span></button>
        </div>`;
    };
    const [top, ...rest] = list;
    const more = Boolean(d.comboMore);
    return `<div class="combo-hint" id="combo-hint" role="group" aria-label="Kombi-Vorschläge"${busy ? ' aria-busy="true"' : ''}>
        ${row(top, 0)}
        ${
          rest.length
            ? `<button type="button" class="combo-hint__more" data-act="combo-more" data-focus-key="combo-more" aria-expanded="${more}" aria-controls="combo-more">${I('chevron')}${rest.length === 1 ? '1 weitere Kombi passt' : `${rest.length} weitere Kombis passen`}</button>
              <div class="combo-hint__rest" id="combo-more"${more ? '' : ' hidden'}>${rest.map((s, i) => row(s, i + 1)).join('')}</div>`
            : ''
        }
      </div>`;
  };
  // Ansage bei Ablehnung nur der Kern; was zu tun ist, steht an der Gruppe und hängt per aria-describedby an
  // „Kombi lösen“.
  const comboCore = (d, g, code) => {
    const c = comboById(g.offerId);
    const core = {
      combo_not_found: 'gibt es nicht mehr',
      combo_not_valid_today: `gilt nicht am ${dayInfo(orderDay(d)).short}`,
      combo_wrong_order_type: `gilt nicht für ${typeOf(d.type).label}`,
      combo_mismatch: 'passt nicht mehr zu den Teilen',
      combo_not_cheaper: 'ist nicht billiger als nach Karte',
    }[code];
    return `Kombi ${c.name} ${core ?? 'gilt so nicht'}.`;
  };
  // Beim Ändern: Eine berührte Position löst die Kombi sichtbar auf; gilt sie noch, steht sie wieder als Vorschlag da.
  const comboNotice = (d) => {
    const n = d.comboNotice;
    if (!n) return '';
    const again = suggestions(d).some((s) => s.offer.name === n.name);
    return `<div class="note note--info combo-notice">${I('info')}<div><b>Kombi ${esc(n.name)} aufgelöst, Preise nach Karte</b><span>${n.touched ? 'Eine Position der Kombi wurde geändert. ' : ''}${again ? 'Sie passt noch: über der Summe neu wählen.' : 'Neu wählen geht, sobald die Teile wieder passen.'}</span></div></div>`;
  };

  // Schritt 2 Lieferung: Summe mit Gebühr der Zone, Lieferzeit, Anlegen mit Grund, falls es noch nicht geht.
  const deliverySum = (d) => {
    const { subtotal } = totals(d);
    const t = terms(d);
    const min = minutesOf(d);
    if (t.state !== 'zone')
      return `${goodsRows(d, subtotal)}${changedHint(d)}<span class="sum__hint">${t.state === 'outside' ? 'Außerhalb des Liefergebiets: keine Liefergebühr hinterlegt.' : 'Liefergebühr folgt mit der Zone.'}</span>`;
    return `
      <span>Warenwert</span><span>${M.euro(subtotal)}</span>
      <span>Liefergebühr ${t.zone.name}</span><span>${M.euro(t.zone.fee)}</span>
      ${totalRow(d, 'Summe', d.total ? d.total.cents : subtotal + t.zone.fee)}${changedHint(d)}
      ${whenOf(d) === 'preorder' ? preHint(d) : min !== null ? `<span class="sum__hint">Lieferzeit ${M.minutesLabel(min)}</span>` : ''}`;
  };
  const pickupSum = (d) => {
    const { subtotal } = totals(d);
    return `${totalRow(d, 'Summe', d.total ? d.total.cents : subtotal)}${changedHint(d)}
      ${whenOf(d) === 'preorder' ? preHint(d) : `<span class="sum__hint">${d.type === 'pickup' ? 'Abholung' : 'Fertig'} in ${M.minutesLabel(minutesOf(d))}</span>`}`;
  };
  // „Anlegen“ steht immer gleich da (Sirat 2026-10-18). Sind Felder leer, öffnet der Tipp ein Hinweis-
  // Blatt mit „Trotzdem anlegen“ und „Zurück zum Ausfüllen“; gesperrt wird nur bei blockReason.
  const createButton = (d) => {
    const why = blockReason(d);
    return `${why ? `<p class="blocked" id="create-why">${esc(why)}</p>` : ''}
      <button type="button" class="btn btn--primary btn--big ticket__create" data-act="create" data-focus-key="create"${why ? ' aria-disabled="true" aria-describedby="create-why"' : ''}>${I('printer')}<span>Anlegen<span class="next__more"> · Bon drucken</span></span></button>`;
  };
  const emptySheet = () => {
    const empty = empties(D());
    const stop = stopApplies(D());
    const addressGap = empty.includes('street') || empty.includes('house');
    const title =
      stop && !empty.length
        ? 'Annahmestopp aktiv'
        : stop
          ? 'Bitte prüfen'
          : 'Nicht alles ausgefüllt';
    const items = [...(stop ? [STOP_TEXT[S.stop]] : []), ...empty.map((k) => EMPTY_TEXT[k][1])];
    return `
      <div class="scrim" data-act="fill"></div>
      <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="empty-list">
        <div class="sheet__head"><h2 id="sheet-title">${title}</h2></div>
        <ul class="empty-list" id="empty-list">${items.map((t) => `<li>${I('alert')}<span>${esc(t)}</span></li>`).join('')}</ul>
        ${addressGap ? '<p class="form__hint">Die Bestellung trägt dann „Adresse nachtragen“. Nachtragen geht später im Detailblatt der Übersicht.</p>' : ''}
        <div class="sheet__actions">
          <button type="button" class="btn btn--primary btn--big" data-act="create-anyway" data-focus-key="create-anyway">${I('printer')}Trotzdem anlegen</button>
          <div class="secondary"><button type="button" class="btn" data-act="fill" data-focus-key="fill">${empty.length ? 'Zurück zum Ausfüllen' : 'Nicht anlegen'}</button></div>
        </div>
      </aside>`;
  };

  // Der Zettel hat drei Teile: Kopf und Rest werden neu gezeichnet, das Rufnummer-Feld dazwischen nie
  // (sonst gingen Cursor und Tastatur verloren). Die Rufnummer steht oben, wie auf dem Papierzettel:
  // sie kann zuerst, zwischendurch oder zuletzt kommen (Sirat 2026-10-18).
  const ticketHead = () => `
      <h2 id="ticket-title" tabindex="-1">Bestellzettel</h2>
      <span class="ticket__meta">${type().label} · ${articles(totals().count)}</span>`;

  // ---------- Ändern: Zettel-Fuß, Speichern, Kunde nur zum Lesen ----------
  const amendBlock = (d) => {
    if (!S.online)
      return 'Offline: Änderung erst mit Verbindung speichern; bis dahin den Zettel in der Küche von Hand ergänzen.';
    if (d.amend.status === 'rejected') return 'Nicht mehr offen: nichts zu speichern.';
    if (!d.lines.length) return 'Keine Position mehr. Ganz absagen über „Stornieren“ in der Übersicht.';
    const off = d.lines.find((l) => !itemById(l.itemId).available);
    if (off) return `${itemById(off.itemId).name} ist inzwischen aus. Entfernen oder ersetzen.`;
    if (d.type === 'delivery' && terms(d).state === 'outside') return 'Außerhalb des Liefergebiets.';
    if (d.type === 'delivery' && zoneLost(d)) return ZONE_TO_CHOOSE;
    // Wer die Adresse hier ändert, gibt sie ganz an (amendOrder); eine bestehende Lücke sperrt nichts.
    if (
      (needsAddress(d) || addressChanged(d)) &&
      (!d.cust.street.trim() || !d.cust.house.trim() || !d.cust.place)
    )
      return 'Für die Lieferung fehlt noch die Adresse (Straße, Hausnummer, Zone).';
    if (comboBlock(d)) return comboBlock(d);
    if (amendSig(d) === d.amend.base) return 'Noch nichts geändert.';
    return null;
  };
  const belowMin = (d) => {
    const t = terms(d);
    return d.type === 'delivery' && t.state === 'zone' && totals(d).subtotal < t.zone.min ? t.zone : null;
  };
  const amendSum = (d) => {
    const { subtotal } = totals(d);
    const t = terms(d);
    const fee = feeOf(d);
    const zone = d.type === 'delivery' && t.state === 'zone';
    const z = belowMin(d);
    return `
      ${zone ? `<span>Warenwert</span><span>${M.euro(subtotal)}</span><span>Liefergebühr ${t.zone.name}</span><span>${M.euro(fee)}</span>` : ''}
      <span class="total">Neue Summe</span><span class="total">${M.euro(subtotal + fee)}</span>
      <span class="sum__hint">Bisher ${M.euro(d.amend.origTotal)} · der Server rechnet beim Speichern neu.</span>
      ${z ? `<span class="sum__hint warn-note">Unter dem Mindestbestellwert von ${M.euro(z.min)}. Speichern geht trotzdem (Änderung).</span>` : ''}`;
  };
  const saveButton = (d) => {
    const why = amendBlock(d);
    return `${why ? `<p class="blocked" id="create-why">${esc(why)}</p>` : ''}
      <button type="button" class="btn btn--primary btn--big ticket__create" data-act="create" data-focus-key="create"${why ? ' aria-disabled="true" aria-describedby="create-why"' : ''}>${I('check')}<span>Änderung speichern</span></button>`;
  };
  // Kontakt ändert amendOrder nicht: zum Lesen, damit man die richtige Bestellung vor sich hat. Die
  // Adresse steht mit „Ändern“ da (Schritt 2), sobald es eine Lieferung ist.
  const amendWho = (d) => {
    const place = M.placeById(d.cust.place)?.name;
    const gap = d.amend.origGap && d.type === 'delivery';
    const addr =
      d.type === 'delivery' && (d.cust.street || gap)
        ? `${[`${d.cust.street} ${d.cust.house}`.trim(), place].filter(Boolean).join(', ') || 'ohne Adresse'}${d.cust.floor.trim() ? ` · ${d.cust.floor.trim()}` : ''}`
        : '';
    return `
      <div class="who ticket__who">
        ${d.cust.name ? `<p>${I('user')}<span>${esc(d.cust.name)}</span></p>` : ''}
        ${d.cust.phone ? `<p>${I('phone')}<span>${esc(d.cust.phone)}</span></p>` : ''}
        ${addr ? `<p class="who__addr">${I('pin')}<span>${esc(addr)}${addressChanged(d) ? ' <b class="who__new">neu</b>' : ''}${gap ? '<span class="warn-note ticket__flag">Adresse nachtragen: im Detailblatt der Übersicht.</span>' : ''}${zoneLost(d) ? '<span class="warn-note ticket__flag">Zone neu wählen: Die Zone der Bestellung wird nicht mehr angeboten.</span>' : ''}</span>${d.step === 'items' && !gap ? '<button type="button" class="btn" data-act="step" data-step="customer" data-focus-key="addr-edit">Ändern<span class="visually-hidden">: Adresse</span></button>' : ''}</p>` : ''}
        <p class="form__hint">Kontakt hier nur zum Lesen. ${gapTag('amendOrder ändert Positionen und Bestellart; Kontakt, Notiz und Zeit fehlen (FA-11 T14).')}</p>
      </div>`;
  };
  const amendTicket = (d) => {
    const lines = d.lines.length
      ? `${comboNotice(d)}<ul class="cart" aria-label="Positionen">${cartLines(d)}</ul>${d.step === 'items' ? '<p class="cart__hint">Position antippen für Extras und Notiz.</p>' : ''}`
      : '<p class="ticket__empty">Keine Position mehr. Ganz absagen über „Stornieren“ in der Übersicht.</p>';
    const next =
      needsAddress(d) && d.step === 'items'
        ? '<button type="button" class="btn btn--primary btn--big ticket__next" data-act="step" data-step="customer" data-focus-key="next"><span>Weiter<span class="next__more">: Adresse</span></span></button>'
        : saveButton(d);
    return `
      ${amendWho(d)}
      ${lines}
      <div class="ticket__foot">
        ${comboHint(d)}
        <div class="sum">${amendSum(d)}</div>
        ${next}
        <button type="button" class="btn btn--big ticket__cancel" data-act="cancel" data-focus-key="cancel">Abbrechen</button>
      </div>`;
  };

  const ticket = () => {
    if (D().amend) return amendTicket(D());
    const { subtotal } = totals();
    const delivery = D().type === 'delivery';
    if (D().step === 'customer')
      return `
      ${D().lines.length ? `<ul class="cart" aria-label="Positionen">${cartLines(D())}</ul>` : '<p class="ticket__empty">Noch leer. Unter „1 Artikel“ aufnehmen.</p>'}
      <div class="ticket__foot">${bigNote(D())}
        ${comboHint(D())}
        <div class="sum">${delivery ? deliverySum(D()) : pickupSum(D())}</div>
        ${createButton(D())}
        <button type="button" class="btn btn--big ticket__cancel" data-act="cancel" data-focus-key="cancel">Abbrechen</button>
      </div>`;
    return `
      ${
        D().lines.length
          ? `<ul class="cart" aria-label="Positionen">${cartLines(D())}</ul><p class="cart__hint">Position antippen für Extras und Notiz.</p>`
          : '<p class="ticket__empty">Noch leer. Artikel per Nummer oder Name suchen und die Größe antippen.</p>'
      }
      <div class="ticket__foot">${bigNote(D())}
        ${comboHint(D())}
        <div class="sum">
          ${delivery ? goodsRows(D(), subtotal) : totalRow(D(), 'Summe', D().total ? D().total.cents : subtotal)}
          ${changedHint(D())}
          ${delivery ? '<span class="sum__hint">Liefergebühr und Mindestbestellwert folgen mit der Adresse.</span>' : ''}
        </div>
        ${
          // Schritt 1 führt mit „Weiter“ zu Schritt 2; dort steht „Anlegen“ (Zweig oben).
          D().step === 'items'
            ? `${openWhy(D()) ? `<p class="blocked" id="next-why">${esc(openWhy(D()))}</p>` : ''}<button type="button" class="btn btn--primary btn--big ticket__next" data-act="step" data-step="customer" data-focus-key="next"${openWhy(D()) ? ' aria-disabled="true" aria-describedby="next-why"' : ''}><span>Weiter<span class="next__more">: ${esc(type().next)}</span></span></button>`
            : ''
        }
        <button type="button" class="btn btn--big ticket__cancel" data-act="cancel" data-focus-key="cancel">Abbrechen</button>
      </div>`;
  };

  // Handy: der Zettel steht unter der Liste, diese Leiste hält Stand und Weiter sichtbar.
  // Passt eine Kombi, zeigt die Leiste einen ruhigen Merker; er springt zur Vorschlagszeile im Zettel (kein Ton, keine
  // Ansage: die Vorschlagszeile selbst ist der Hinweis).
  const comboMark = (d) =>
    suggestions(d).length
      ? '<button type="button" class="btn mbar__combo" data-act="tocombo" data-focus-key="tocombo">Kombi<span class="visually-hidden"> passt: zum Vorschlag</span></button>'
      : '';
  // Neben dem Merker blendet ein schmales Handy die Zahl der Artikel aus (screen.css); der Vorleser hört sie weiter.
  const ticketLabel = (count, cents) =>
    `<span class="visually-hidden">Bestellzettel: </span><span class="mbar__count">${articles(count)} · </span>${M.euro(cents)}`;
  const bar = () => {
    const { count, subtotal } = totals();
    if (D().amend) {
      const d = D();
      const why = amendBlock(d);
      return `${comboMark(d)}
      <button type="button" class="btn mbar__ticket" data-act="toticket" data-focus-key="toticket">${I('note')}<span>${ticketLabel(count, subtotal + feeOf(d))}</span></button>
      ${
        needsAddress(d) && d.step === 'items'
          ? '<button type="button" class="btn btn--primary" data-act="step" data-step="customer" data-focus-key="bar-next">Weiter</button>'
          : `<button type="button" class="btn btn--primary" data-act="create" data-focus-key="bar-create"${why ? ' aria-disabled="true" aria-describedby="create-why"' : ''}>Speichern</button>`
      }`;
    }
    return `${comboMark(D())}
      <button type="button" class="btn mbar__ticket" data-act="toticket" data-focus-key="toticket">${I('note')}<span>${ticketLabel(count, D().total ? D().total.cents : subtotal)}</span></button>
      ${D().step === 'items' ? '<button type="button" class="btn btn--primary" data-act="step" data-step="customer" data-focus-key="bar-next">Weiter</button>' : ''}`;
  };
  const barCustomer = () => {
    const d = D();
    if (d.amend) return bar();
    const why = blockReason(d);
    const sum = d.total ? d.total.cents : d.type === 'delivery' ? listTotal(d) : totals(d).subtotal;
    return `
      <button type="button" class="btn mbar__back" data-act="step" data-step="items" data-focus-key="bar-back">${I('chevron', 'icon icon--back')}Artikel</button>
      <button type="button" class="btn btn--primary mbar__create" data-act="create" data-focus-key="bar-create"${why ? ' aria-disabled="true" aria-describedby="create-why"' : ''}>${I('printer')}Anlegen · ${M.euro(sum)}</button>`;
  };

  // Eingehende KI-Bestellung, unten: die Eingabe bleibt stehen, Quittieren geht mit einem Tipp.
  const kiTime = (k) => `Bon druckt von selbst in ${mmss(k.left)}`;
  const kiBar = () => {
    const k = S.ki;
    if (!k || k.acked) return '';
    const printed = k.left <= 0;
    return `
      <section class="kibar" aria-labelledby="kibar-title">
        ${I(printed ? 'printer' : 'ai')}
        <div class="kibar__what">
          <b id="kibar-title">${printed ? 'Unquittiert gedruckt' : 'Neue KI-Bestellung'} ${k.no} · ${k.typeLabel} · ${M.euro(k.total)}</b>
          <span><span class="kibar__who">${esc(k.name)} · ${esc(k.address)} · </span><span class="kibar__time">${printed ? 'die 2 Minuten sind um, der Bon liegt in der Küche' : kiTime(k)}</span></span>
        </div>
        <div class="kibar__actions">
          <button type="button" class="btn btn--attention" data-act="ack" data-focus-key="ack">${I('check')}${printed ? 'Nachträglich quittieren' : 'Quittieren'}</button>
          <button type="button" class="btn" data-act="kiview" data-focus-key="kiview">Ansehen</button>
        </div>
        ${printed ? '' : `<span class="kibar__bar" aria-hidden="true"><span style="width:${Math.round((k.left / ACK_SECONDS) * 100)}%"></span></span>`}
      </section>`;
  };

  // ---------- Schritt 2 Lieferung: Kunde und Adresse ----------
  // Das Gerüst wird je Entwurf einmal gezeichnet (Eingabefelder behalten Cursor und Tastatur); danach
  // ändern sich nur Vorschläge, Liefergebiet, Lieferzeit, „Adresse merken?“ und Fehlertexte.
  const field = (
    d,
    key,
    label,
    { type: t = 'text', mode, optional = false, cls = '', auto = 'off' } = {},
  ) => `
    <div class="field ${cls}">
      <label class="field__label" for="f-${key}">${label}${optional ? ' <span class="field__opt">· freiwillig</span>' : ''}</label>
      <input class="field__input" id="f-${key}" type="${t}"${mode ? ` inputmode="${mode}"` : ''} autocomplete="${auto}" data-field="${key}" value="${esc(d.cust[key])}" aria-describedby="err-${key}" />
      <p class="warn-note" id="err-${key}"></p>
    </div>`;

  // Die Rufnummer fehlt hier bewusst: sie steht oben im Bestellzettel, eine Stelle, egal wann sie fällt.
  const customerForm = (d) => `
    <div class="form">
      <section class="form__group" aria-labelledby="g-kunde">
        <h2 class="form__title" id="g-kunde" tabindex="-1">Kunde</h2>
        ${field(d, 'name', 'Name', { auto: 'off' })}
      </section>
      <section class="form__group" aria-labelledby="g-adresse">
        <h2 class="form__title" id="g-adresse">Adresse</h2>
        ${addressFields(d)}
      </section>
      <section class="form__group" aria-labelledby="g-zeit">
        <h2 class="form__title" id="g-zeit">Lieferzeit</h2>
        <div id="c-time"></div>
      </section>
      <section class="form__group" id="s-merken" aria-labelledby="g-merken"${d.cust.street.trim() ? '' : ' hidden'}>
        <h2 class="form__title" id="g-merken">Adresse merken?</h2>
        <div id="c-remember"></div>
      </section>
      <section class="form__group">
        <label class="form__title" for="f-note">Notiz für Küche und Fahrer <span class="field__opt">· freiwillig</span></label>
        <textarea class="field__input field__input--area" id="f-note" data-field="note" maxlength="500" rows="2" placeholder="z. B. beim Nachbarn klingeln">${esc(d.cust.note)}</textarea>
      </section>
    </div>`;

  // Wechsel zu Lieferung beim Ändern: nur die Adresse (AmendToDelivery.delivery_address).
  const amendAddressForm = (d) => `
    <div class="form">
      <section class="form__group" aria-labelledby="g-adresse">
        <h2 class="form__title" id="g-adresse" tabindex="-1">${needsAddress(d) ? 'Adresse für die Lieferung' : 'Adresse ändern'}</h2>
        <p class="form__hint">${
          needsAddress(d)
            ? `Bisher ${esc(typeOf(d.amend.origType).label)}. Der Server prüft Liefergebiet und rechnet die Liefergebühr dazu.`
            : `Der Server prüft das Liefergebiet neu und rechnet Liefergebühr und Mindestbestellwert neu. ${gapTag('Reine Adressänderung fehlt im Backend: amendOrder nimmt delivery_address nur beim Wechsel zu Lieferung (FA-11 3d, T14).')}`
        }</p>
        ${addressFields(d)}
      </section>
    </div>`;

  // Straße mit Vorschlägen, Hausnummer, Ort, Stockwerk, Liefergebiet: gleich für Neuanlage und Ändern.
  const addressFields = (d) => `
        <div class="form__row form__row--street">
          <div class="field field--combo">
            <label class="field__label" for="f-street">Straße</label>
            <div class="field__box">
              <input class="field__input" id="f-street" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="c-sug" autocomplete="off" data-field="street" value="${esc(d.cust.street)}" aria-describedby="c-sug-none err-street" />
              <ul class="sug" id="c-sug" role="listbox" aria-label="Straßen aus dem Liefergebiet" hidden></ul>
            </div>
            <p class="field__hint" id="c-sug-none"></p>
            <p class="warn-note" id="err-street"></p>
          </div>
          ${field(d, 'house', 'Hausnummer')}
        </div>
        <div class="form__row">
          <div class="field">
            <label class="field__label" for="f-place">Zone</label>
            <div class="field__box">
              <select class="field__input field__select" id="f-place" data-field="place" aria-describedby="err-place${zoneLost(d) ? ' zone-lost' : ''}">
                <option value=""${d.cust.place ? '' : ' selected'}>Bitte wählen</option>
                ${M.places.map((p) => `<option value="${esc(p.id)}"${d.cust.place === p.id ? ' selected' : ''}>${esc(p.name)} · ${esc(p.postal_code)}</option>`).join('')}
                <option value="other"${d.cust.place === 'other' ? ' selected' : ''}>Andere Adresse (nicht im Liefergebiet)</option>
              </select>
              ${I('chevron', 'icon field__chevron')}
            </div>
            <p class="warn-note" id="err-place"></p>
            ${zoneLost(d) ? `<p class="warn-note" id="zone-lost">Die Zone ${esc(zoneLost(d))} wird nicht mehr angeboten. Bitte die Zone neu wählen.</p>` : ''}
          </div>
          ${field(d, 'floor', 'Stockwerk', { optional: true })}
        </div>
        <div id="c-other"></div>
        <div id="c-zone" aria-live="polite"></div>`;

  // ---------- Schritt 2 Abholung und Mitnehmen: Kunde ----------
  // Mitnehmen sieht aus wie Abholung (Sirat 2026-10-18); flovu kassiert vorerst nichts, bezahlt wird
  // an der Kasse des Restaurants. Unterschied: bei Mitnehmen ist der Name freiwillig (FA-05 Runde 57).
  // Wie die Lieferung ohne Adresse (FA-05 1a): Name, Abholzeit aus dem Abhol-Raster, Notiz. Kein
  // „Kunde merken?“ bei Abholung (Sirat 2026-10-18).
  // Bezahlt wird bei der Übergabe, bar (FA-15) — hier nur angezeigt, nichts zu wählen.
  const pickupForm = (d) => `
    <div class="form">
      <section class="form__group" aria-labelledby="g-kunde">
        <h2 class="form__title" id="g-kunde" tabindex="-1">Kunde</h2>
        ${field(d, 'name', 'Name', { optional: d.type === 'takeaway' })}
        ${d.type === 'takeaway' ? '<p class="form__hint">Aufgerufen wird über die Bestellnummer; ein Name steht zusätzlich auf dem Bon.</p>' : ''}
      </section>
      <section class="form__group" aria-labelledby="g-zeit">
        <h2 class="form__title" id="g-zeit">${d.type === 'pickup' ? 'Abholzeit' : 'Fertig in'}</h2>
        <div id="c-time"></div>
      </section>
      <section class="form__group" aria-labelledby="g-zahlung">
        <h2 class="form__title" id="g-zahlung">Zahlung</h2>
        <p class="zone">${I('info')}<span>${d.type === 'pickup' ? 'Bezahlt wird bei der Abholung' : 'Bezahlt wird'} an der Kasse des Restaurants. flovu kassiert nicht.</span></p>
      </section>
      <section class="form__group">
        <label class="form__title" for="f-note">Notiz für die Küche <span class="field__opt">· freiwillig</span></label>
        <textarea class="field__input field__input--area" id="f-note" data-field="note" maxlength="500" rows="2" placeholder="${d.type === 'pickup' ? 'z. B. holt der Nachbar ab' : 'z. B. Besteck dazu'}">${esc(d.cust.note)}</textarea>
      </section>
    </div>`;
  const updatePickup = (d) => {
    setPart('g-zeit', d.type === 'pickup' ? 'Abholzeit' : whenOf(d) === 'preorder' ? 'Fertig um' : 'Fertig in');
    updateTime(d);
    $('err-name').textContent =
      d.warned && d.type === 'pickup' && !d.cust.name.trim() ? EMPTY_TEXT.name[1] : '';
  };

  const zoneBox = (d) => {
    const t = terms(d);
    if (t.state === 'unknown')
      return `<p class="zone">${I('pin')}<span>Liefergebiet steht fest, sobald die Zone gewählt ist.</span></p>`;
    if (t.state === 'outside')
      return `<div class="zone zone--out">${I('alert')}<div><b>Außerhalb des Liefergebiets</b><span>${d.cust.otherPlace.trim() ? `${esc(d.cust.otherPlace.trim())} gehört` : 'Dieser Ort gehört'} zu keiner Zone.</span>
        <div class="zone__acts"><button type="button" class="btn" data-act="topickup" data-focus-key="topickup">Zu Abholung wechseln</button><button type="button" class="btn" data-act="gap" data-gap="outside" data-focus-key="gap-outside">Trotzdem liefern ${gapTag(GAPS.outside)}</button></div></div></div>`;
    const z = t.zone;
    const short = z.min - totals(d).subtotal;
    if (short > 0 && d.amend)
      return `<div class="zone zone--short">${I('alert')}<div><b>${z.name} · noch ${M.euro(short)} bis zum Mindestbestellwert ${M.euro(z.min)}</b><span>Bei einer Änderung wird nur gewarnt; speichern geht trotzdem.</span></div></div>`;
    if (short > 0)
      return `<div class="zone zone--short">${I('alert')}<div><b>${z.name} · noch ${M.euro(short)} bis zum Mindestbestellwert ${M.euro(z.min)}</b><span>Liefergebühr ${M.euro(z.fee)}, gezählt wird der Warenwert ohne Gebühr.</span>
        <div class="zone__acts"><button type="button" class="btn" data-act="moreitems" data-focus-key="moreitems">Artikel ergänzen</button><button type="button" class="btn" data-act="gap" data-gap="minimum" data-focus-key="gap-minimum">Trotzdem anlegen ${gapTag(GAPS.minimum)}</button></div></div></div>`;
    return `<p class="zone zone--ok">${I('check')}<span><b>${z.name}</b> · Liefergebühr ${M.euro(z.fee)} · Mindestbestellwert ${M.euro(z.min)} erreicht</span></p>`;
  };

  // ---------- Zeit-Abschnitt: Dauer oder Vorbestellung (FA-05 Schritt 5 und 1c) ----------
  // Dauer: nur Rasterwerte, Zonenwert vorausgewählt. Vorbestellung: Datum und feste Uhrzeit, kein Zeitfenster.
  // Zwei native Felder (Sirat 2026-11-05): am Tablet öffnet ein Tipp die Auswahl des Geräts, jeder Tag und jede
  // Uhrzeit ist direkt wählbar. Geht die Zeit nicht, nennt die Zeile darunter den Grund und „Anlegen“ bleibt
  // gesperrt; im Produkt entscheidet der Server (Öffnungszeit zur Wunschzeit).
  // Öffnungszeiten wie im Inhaber-Bereich (inhaber-oeffnungszeiten).
  const DAY_MS = 86400000;
  const nowMinutes = () => (S.closed ? 15 * 60 + 20 : 19 * 60 + 42);
  const OPENING = {
    0: [['12:00', '22:00']],
    1: [],
    2: [['11:30', '14:00'], ['17:00', '22:00']],
    3: [['11:30', '14:00'], ['17:00', '22:00']],
    4: [['11:30', '14:00'], ['17:00', '22:00']],
    5: [['17:00', '23:00']],
    6: [['17:00', '01:00']],
  };
  const CLOSURES = [
    { from: '2026-12-24', to: '2026-12-24', word: 'Feiertag', windows: [] },
    { from: '2026-12-31', to: '2026-12-31', word: 'Andere Zeiten', windows: [['17:00', '20:00']] },
    { from: '2027-01-11', to: '2027-01-24', word: 'Urlaub', windows: [] },
  ];
  const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const clockOf = (min) =>
    `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; // taste-skill-ignore: Uhrzeit
  const utcOf = (iso) => Date.parse(`${iso}T00:00:00Z`);
  const dayInfo = (iso) => {
    const date = new Date(utcOf(iso));
    const offset = Math.round((utcOf(iso) - utcOf(TODAY_ISO)) / DAY_MS);
    const closure = CLOSURES.find((c) => iso >= c.from && iso <= c.to);
    const windows = closure ? closure.windows : OPENING[date.getUTCDay()];
    const short = `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()}.${date.getUTCMonth() + 1}.`;
    return {
      short,
      name: offset === 0 ? `Heute, ${short}` : offset === 1 ? `Morgen, ${short}` : short,
      windows,
      restWord: windows.length ? null : (closure?.word ?? 'Ruhetag'),
    };
  };
  const hoursText = (windows) => windows.map(([a, b]) => `${a} bis ${b}`).join(', ');
  // Das Fenster, das diese Uhrzeit trägt. Ein Fenster über Mitternacht (Samstag bis 01:00) gilt nach
  // Mitternacht am folgenden Kalendertag weiter.
  const openWindow = (iso, min) => {
    const same = dayInfo(iso).windows.find(([a, b]) => {
      const from = toMinutes(a);
      const to = toMinutes(b);
      return min >= from && min < (to <= from ? 24 * 60 : to);
    });
    if (same) return same;
    const before = new Date(utcOf(iso) - DAY_MS).toISOString().slice(0, 10);
    return (
      dayInfo(before).windows.find(([a, b]) => toMinutes(b) <= toMinutes(a) && min < toMinutes(b)) ??
      null
    );
  };

  // Frühere Entwürfe dieser Browser-Sitzung kennen das Feld date noch nicht.
  const pre = (d) => {
    if (d.cust.pre?.date === undefined) d.cust.pre = { date: TODAY_ISO, time: '' };
    return d.cust.pre;
  };
  // Bei geschlossenem Restaurant geht von Hand nur die Vorbestellung, deshalb ist sie dann vorgewählt.
  const whenOf = (d) => d.cust.when ?? (S.closed ? 'preorder' : 'minutes');
  const whenText = (d) => {
    const { date, time } = pre(d);
    return `${date ? dayInfo(date).name : 'Kein Datum'}${time ? ` · ${time}` : ''}`;
  };
  const preStatus = (d) => {
    const { date, time } = pre(d);
    if (!date)
      return { state: 'none', field: 'date', title: 'Datum wählen', text: '', block: 'Erst das Datum wählen.' };
    const info = dayInfo(date);
    if (date < TODAY_ISO) {
      const title = `${info.short} ist schon vorbei`;
      return { state: 'past', field: 'date', title, text: `Heute ist ${dayInfo(TODAY_ISO).short}.`, block: `${title}.` };
    }
    if (info.restWord) {
      const title = `${info.short}: ${info.restWord}`;
      return { state: 'rest', field: 'date', title, text: 'Anderen Tag wählen.', block: `${title}. Anderen Tag wählen.` };
    }
    const hours = `Geöffnet von ${hoursText(info.windows)}`;
    if (!time) return { state: 'none', title: hours, text: 'Uhrzeit wählen.', block: 'Erst die Uhrzeit wählen.' };
    const min = toMinutes(time);
    if (date === TODAY_ISO && min <= nowMinutes()) {
      const title = `${time} ist schon vorbei`;
      return { state: 'past', field: 'time', title, text: `Jetzt ist es ${clockOf(nowMinutes())}.`, block: `${title}.` };
    }
    const open = openWindow(date, min);
    if (!open) {
      const title = `Um ${time} geschlossen`;
      return { state: 'closed', field: 'time', title, text: `${hours}.`, block: `${title}. ${hours}.` };
    }
    return { state: 'ok', title: `Geöffnet von ${hoursText([open])}`, text: '', block: null };
  };
  // Hält „Anlegen“ an, solange die Zeit nicht geht. Bei Dauer zählt, ob das Restaurant gerade offen hat.
  const timeBlock = (d) => {
    if (whenOf(d) === 'preorder') return d.amend ? null : preStatus(d).block;
    return S.closed ? `Geschlossen: das Restaurant öffnet heute um ${M.settings.opensAt}.` : null;
  };
  const preHint = (d) =>
    `<span class="sum__hint">Vorbestellung: ${esc(whenText(d))}${pre(d).time ? '' : ' · Uhrzeit fehlt'}</span>`;

  // Die beiden Felder stehen fest im Abschnitt und werden nie neu gebaut: Sonst gingen beim Tippen Cursor und
  // die offene Auswahl des Geräts verloren. Neu gezeichnet wird nur die Zeile darunter (updateTime).
  const preFields = () => `
      <div class="pre-fields">
        <div class="field">
          <label class="field__label" for="f-pre-date">Datum</label>
          <input class="field__input" id="f-pre-date" type="date" min="${TODAY_ISO}" autocomplete="off" data-pre="date" aria-describedby="c-pre-state" />
        </div>
        <div class="field">
          <label class="field__label" for="f-pre-time">Uhrzeit</label>
          <input class="field__input" id="f-pre-time" type="time" autocomplete="off" data-pre="time" aria-describedby="c-pre-state" />
        </div>
      </div>
      <div class="pre-state" id="c-pre-state"></div>`;
  const preStateBox = (d) => {
    const st = preStatus(d);
    const state =
      st.state === 'ok'
        ? `<p class="zone zone--ok">${I('check')}<span><b>${st.title}</b></span></p>`
        : st.state === 'none'
          ? `<p class="zone">${I('clock')}<span><b>${st.title}</b>${st.text ? ` · ${st.text}` : ''}</span></p>`
          : `<div class="zone zone--out">${I('alert')}<div><b>${st.title}</b><span>${st.text}</span></div></div>`;
    return `<p class="when">${I('calendar')}<span>${whenText(d)}</span></p>
      ${state}`;
  };
  const updateTime = (d) => {
    const before = partCache.get('c-time');
    setPart('c-time', timeBox(d));
    if (partCache.get('c-time') !== before) partCache.delete('c-pre-state');
    if (whenOf(d) !== 'preorder') return;
    const p = pre(d);
    const bad = preStatus(d).block ? preStatus(d).field : null;
    for (const key of ['date', 'time']) {
      const el = $(`f-pre-${key}`);
      if (document.activeElement !== el) el.value = p[key];
      if (bad === key) el.setAttribute('aria-invalid', 'true');
      else el.removeAttribute('aria-invalid');
    }
    setPart('c-pre-state', preStateBox(d));
  };
  const durationBox = (d) => {
    if (S.closed)
      return `<div class="zone zone--out">${I('clock')}<div><b>Jetzt geschlossen</b><span>Öffnet heute um ${M.settings.opensAt}. Vorbestellung geht.</span></div></div>`;
    const t = terms(d);
    const sel = minutesOf(d);
    const pickup = d.type !== 'delivery';
    const hint = pickup
      ? `Vorausgewählt: ${M.minutesLabel(M.settings.pickupDefault)}.`
      : t.state === 'zone'
        ? `Vorausgewählt: ${M.minutesLabel(t.zone.minutes)} aus ${t.zone.name}.`
        : 'Der Wert kommt mit der Zone.';
    return `<p class="form__hint">${hint}</p>
      <div class="chips" role="group" aria-labelledby="g-zeit">${M.raster(
        pickup ? M.settings.pickupStep : M.settings.deliveryStep,
        pickup ? M.settings.pickupMax : M.settings.deliveryMax,
      )
        .map(
          (m) =>
            `<button type="button" class="btn" data-act="time" data-min="${m}" data-focus-key="time-${m}" aria-pressed="${sel === m}">${sel === m ? I('check') : ''}${M.minutesLabel(m)}</button>`,
        )
        .join('')}</div>`;
  };
  const timeBox = (d) => {
    const when = whenOf(d);
    const seg = [
      ['minutes', 'Dauer', 'clock'],
      ['preorder', 'Vorbestellung', 'calendar'],
    ]
      .map(
        ([key, label, icon]) =>
          `<button type="button" class="btn" data-act="when" data-val="${key}" data-focus-key="when-${key}" aria-pressed="${when === key}">${I(when === key ? 'check' : icon)}${label}</button>`,
      )
      .join('');
    return `<div class="timebox">
      <div class="seg seg--when" role="group" aria-labelledby="g-zeit">${seg}</div>
      ${when === 'preorder' ? preFields() : durationBox(d)}
    </div>`;
  };

  const rememberBox = (d) => `
    <p class="form__hint">Den Kunden fragen. ${d.known ? 'Bekannter Kunde, schon gemerkt: Ja aktualisiert den Eintrag, Nein lässt ihn unverändert.' : 'Nur bei Ja werden Rufnummer, Name und Adresse beim Restaurant gespeichert, vorerst 24 Monate.'} ${gapTag('Kundeneintrag und Einwilligungs-Nachweis fehlen im Backend (FA-05 Weg B, ADR 0007).')}</p>
    <div class="chips" role="group" aria-labelledby="g-merken" aria-describedby="err-remember">
      <button type="button" class="btn" data-act="remember" data-val="ja" data-focus-key="rem-ja" aria-pressed="${d.cust.remember === 'ja'}">Ja, merken</button>
      <button type="button" class="btn" data-act="remember" data-val="nein" data-focus-key="rem-nein" aria-pressed="${d.cust.remember === 'nein'}">Nein</button>
    </div>
    <p class="warn-note" id="err-remember">${d.warned && d.cust.remember === null ? EMPTY_TEXT.remember[1] : ''}</p>`;

  const partCache = new Map();
  const setPart = (id, html) => {
    const el = $(id);
    if (!el || partCache.get(id) === html) return;
    partCache.set(id, html);
    el.innerHTML = html;
  };
  const updateCustomer = (d) => {
    setPart('c-zone', zoneBox(d));
    updateTime(d);
    setPart('c-remember', rememberBox(d));
    const rememberSection = $('s-merken');
    if (rememberSection) rememberSection.hidden = !d.cust.street.trim();
    // Straßenvorschläge als Liste unter dem Feld (Combobox-Muster).
    const street = $('f-street');
    const sugs = d.sug.open ? M.streetSuggestions(d.cust.street) : [];
    const ul = $('c-sug');
    ul.hidden = !sugs.length;
    street.setAttribute('aria-expanded', String(sugs.length > 0));
    if (d.sug.active >= 0 && sugs[d.sug.active])
      street.setAttribute('aria-activedescendant', `sug-${d.sug.active}`);
    else street.removeAttribute('aria-activedescendant');
    setPart(
      'c-sug',
      sugs
        .map(
          (s, i) =>
            `<li class="sug__opt" role="option" id="sug-${i}" data-act="sug" data-i="${i}" aria-selected="${i === d.sug.active}"><b>${esc(s.street)}</b><span>${esc(s.district ?? '')}</span></li>`,
        )
        .join(''),
    );
    setPart(
      'c-sug-none',
      d.sug.open && !sugs.length && d.cust.street.trim().length >= 2
        ? 'Keine Straße aus dem Liefergebiet. Von Hand fertig schreiben und die Zone wählen.'
        : '',
    );
    // Hinweise „leer“ erst nach dem ersten Tipp auf Anlegen; sie sperren nichts.
    const empty = d.warned ? empties(d) : [];
    // „Anderer Ort“: Freitext für den Ortsnamen, damit Bon und Fahrer wissen, wohin (Ausnahme, Q48).
    setPart(
      'c-other',
      d.cust.place === 'other'
        ? '<div class="field"><label class="field__label" for="f-otherPlace">Ort außerhalb</label><input class="field__input" id="f-otherPlace" type="text" autocomplete="off" data-field="otherPlace" /></div>'
        : '',
    );
    // Wert getrennt setzen: das Feld wird nicht bei jedem Tastendruck neu gebaut.
    const other = $('f-otherPlace');
    if (other && document.activeElement !== other) other.value = d.cust.otherPlace;
    for (const k of ['name', 'street', 'house']) {
      const err = $(`err-${k}`);
      if (err) err.textContent = empty.includes(k) ? EMPTY_TEXT[k][1] : '';
    }
    const errPlace = $('err-place');
    if (errPlace) errPlace.textContent = d.warned && !d.cust.place ? PLACE_MISSING : '';
  };

  const doneView = (d) => {
    const t = terms(d);
    const fee = t.state === 'zone' ? t.zone.fee : 0;
    const isPre = whenOf(d) === 'preorder';
    return `
      <section class="done" aria-labelledby="done-title">
        <svg class="done__wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>
        <h2 id="done-title" tabindex="-1">Bestellung ${d.orderNo} angelegt</h2>
        ${isPre ? `<p class="done__when">${I('calendar')}<span><b>${whenText(d)}</b><span>Vorbestellung</span></span></p>` : ''}
        <p>Bon wird gedruckt. ${(d.type === 'takeaway'
          ? [
              `Aufruf über Nummer ${d.orderNo}${d.cust.name.trim() ? ` (${d.cust.name.trim()})` : ''}`,
              `Summe ${M.euro(d.total ? d.total.cents : totals(d).subtotal)}${d.total ? ' (geändert)' : ''}`,
              isPre ? '' : `fertig in ${M.minutesLabel(minutesOf(d))}`,
            ]
          : d.type === 'pickup'
            ? [
                d.cust.name.trim() || 'ohne Name',
                `Summe ${M.euro(d.total ? d.total.cents : totals(d).subtotal)}${d.total ? ' (geändert)' : ''}`,
                isPre ? '' : `Abholung in ${M.minutesLabel(minutesOf(d))}`,
              ]
            : [
                `${d.cust.street} ${d.cust.house}`.trim() || 'ohne Adresse',
                t.state === 'zone'
                  ? `Summe ${M.euro(d.total ? d.total.cents : totals(d).subtotal + fee)}${d.total ? ' (geändert)' : ''}`
                  : `Warenwert ${M.euro(totals(d).subtotal)}, Liefergebühr offen`,
                isPre ? '' : minutesOf(d) !== null ? M.minutesLabel(minutesOf(d)) : 'ohne Lieferzeit',
              ]
        )
          .filter(Boolean)
          .map(esc)
          .join(' · ')}</p>
        <div class="done__acts">
          <button type="button" class="btn btn--primary btn--big" data-act="done" data-focus-key="done">Fertig</button>
          <button type="button" class="btn btn--big" data-act="newdraft" data-focus-key="done-new">${I('plus')}Neue Bestellung</button>
        </div>
      </section>`;
  };

  // Nach dem Speichern: geänderter Bon wird angeboten, nicht erzwungen (FA-11 Variante B): drucken
  // („GEÄNDERT“, bei Lieferung zwei Exemplare) oder den alten Zettel in der Küche von Hand ergänzen.
  const amendDoneView = (d) => {
    const a = d.amend;
    const bonGap = gapTag('Druck des geänderten Bons fehlt (Druck-Modul, Bon-Layout „GEÄNDERT“).');
    let bon;
    if (!a.printed)
      bon = `<p>Der Bon ist noch nicht gedruckt. Er druckt beim Quittieren schon mit der neuen Fassung.</p>
        <div class="done__acts"><button type="button" class="btn btn--primary btn--big" data-act="afinish" data-msg="Bestellung ${esc(a.no)} geändert." data-focus-key="done">Fertig</button></div>`;
    else if (a.reprint === 'printed')
      bon = `<p>Geänderter Bon wird gedruckt, mit „GEÄNDERT“${d.type === 'delivery' ? ', zwei Exemplare: Küche und Fahrer' : ''}. ${bonGap}</p>
        <div class="done__acts"><button type="button" class="btn btn--primary btn--big" data-act="afinish" data-msg="Bestellung ${esc(a.no)} geändert. Geänderter Bon wird gedruckt." data-focus-key="done">Fertig</button></div>`;
    else
      bon = `<p>${a.reprint === 'driver_informed' ? 'Fahrer anders informiert, protokolliert. ' : ''}Der alte Bon liegt in der Küche. Den geänderten Bon drucken oder den alten Zettel von Hand ergänzen. ${bonGap}</p>
        <div class="done__acts">
          <button type="button" class="btn btn--primary btn--big" data-act="afinish" data-msg="Bestellung ${esc(a.no)} geändert. Geänderter Bon wird gedruckt." data-focus-key="done">${I('printer')}Geänderten Bon drucken</button>
          <button type="button" class="btn btn--big" data-act="afinish" data-msg="Bestellung ${esc(a.no)} geändert. Zettel in der Küche von Hand ergänzen." data-focus-key="done-hand">Zettel von Hand ergänzen</button>
        </div>`;
    return `
      <section class="done" aria-labelledby="done-title">
        <svg class="done__wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>
        <h2 id="done-title" tabindex="-1">Bestellung ${esc(a.no)} geändert</h2>
        <p>Neue Fassung gespeichert · ${esc(typeOf(d.type).label)}${addressChanged(d) ? ` an ${esc(`${d.cust.street} ${d.cust.house}`)}, ${esc(M.placeById(d.cust.place)?.name ?? '')}` : ''}${d.type !== a.origType ? ` statt ${esc(typeOf(a.origType).label)}` : ''} · Summe ${M.euro(a.origTotal)} → ${M.euro(a.newTotal)}. Die Bestellung bleibt offen, Person und Uhrzeit stehen im Protokoll.</p>
        ${a.warning ? `<p class="warn-note">Unter dem Mindestbestellwert; bei einer Änderung erlaubt.</p>` : ''}
        ${bon}
      </section>`;
  };

  // Nicht wegklickbar (FA-11 Runde 64): Betrag einer Lieferung geändert, deren Bon schon gedruckt ist —
  // der Fahrer kassiert bar nach dem Bon. Die Wahl wird protokolliert (order.reprint_decision).
  const reprintSheet = () => {
    const d = D();
    const a = d.amend;
    const sum = a.newTotal !== a.origTotal;
    const addr = addressChanged(d);
    const title =
      sum && addr
        ? 'Betrag und Adresse geändert'
        : sum
          ? `Betrag geändert: ${M.euro(a.origTotal)} → ${M.euro(a.newTotal)}`
          : 'Adresse geändert';
    const why = [
      sum ? 'der Fahrer kassiert bar nach dem Bon' : '',
      addr ? 'auf dem Bon steht noch die alte Adresse' : '',
    ]
      .filter(Boolean)
      .join(', und ');
    return `
      <div class="scrim"></div>
      <aside class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="reprint-text">
        <div class="sheet__head"><h2 id="sheet-title">${title}</h2></div>
        ${
          sum && addr
            ? `<ul class="reprint__what"><li>Betrag: ${M.euro(a.origTotal)} → ${M.euro(a.newTotal)}</li><li>Adresse: ${esc(a.origAddrLabel)} → ${esc(addrLabel(d))}</li></ul>`
            : addr
              ? `<p class="reprint__what">${esc(a.origAddrLabel)} → <b>${esc(addrLabel(d))}</b></p>`
              : ''
        }
        <p id="reprint-text">Der Bon für Bestellung ${esc(a.no)} ist schon gedruckt, ${why}. Fahrer-Bon neu drucken?</p>
        <p class="form__hint">Die Wahl wird protokolliert. ${gapTag('Kern-Befehl recordReprintDecision ist gebaut, die HTTP-Route fehlt; Druck fehlt.')}</p>
        <div class="sheet__actions">
          <button type="button" class="btn btn--primary btn--big" data-act="reprint" data-val="printed" data-focus-key="reprint-print">${I('printer')}Drucken</button>
          <div class="secondary"><button type="button" class="btn" data-act="reprint" data-val="driver_informed" data-focus-key="reprint-other">Fahrer anders informiert</button></div>
        </div>
      </aside>`;
  };

  const confirmSheet = () => `
    <div class="scrim" data-act="keep"></div>
    <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <div class="sheet__head"><h2 id="sheet-title">${D().amend ? 'Änderung verwerfen?' : 'Eingabe verwerfen?'}</h2></div>
      <p>${D().amend ? `Bestellung ${esc(D().amend.no)} bleibt, wie sie war. Es wird nichts gespeichert und nichts gedruckt.` : `${articles(totals().count)} auf dem Zettel gehen verloren. Es wird nichts angelegt und nichts gedruckt.`}</p>
      <div class="sheet__actions">
        <button type="button" class="btn btn--primary btn--big" data-act="keep" data-focus-key="keep">${D().amend ? 'Weiter ändern' : 'Weiter aufnehmen'}</button>
        <div class="secondary"><button type="button" class="btn" data-act="discard" data-focus-key="discard">Verwerfen</button></div>
      </div>
    </aside>`;

  // Wie das Seitenblatt der Übersicht, damit die Annahme vor dem Quittieren alles sieht.
  const kiSheet = () => {
    const k = S.ki;
    const printed = k.left <= 0;
    return `
      <div class="scrim" data-act="close"></div>
      <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="sheet__head"><h2 id="sheet-title">Bestellung ${k.no}</h2><button type="button" class="btn sheet__close" data-act="close" data-focus-key="close">Schließen</button></div>
        <p class="kisheet__state">${I(printed ? 'printer' : 'ai')}${printed ? 'Unquittiert gedruckt' : `KI-Bestellung · <span class="kibar__time">${kiTime(k)}</span>`}</p>
        <ul class="lines" aria-label="Positionen">${k.items
          .map(
            ([q, n, ex, note, c]) =>
              `<li><span>${q}</span><span>${esc(n)}${ex ? `<small>${esc(ex)}</small>` : ''}${note ? `<small class="itemnote">Notiz: ${esc(note)}</small>` : ''}</span><span>${M.euro(c)}</span></li>`,
          )
          .join('')}</ul>
        <div class="sum"><span>Liefergebühr ${k.zone}</span><span>${M.euro(k.fee)}</span><span class="total">Summe</span><span class="total">${M.euro(k.total)}</span></div>
        <div class="who">
          <p>${I('user')}<span>${esc(k.name)}</span></p>
          <p>${I('phone')}<span>${esc(k.phone)}</span></p>
          <p>${I('pin')}<span>${esc(k.address)}, ${esc(k.address2)}</span></p>
        </div>
        <div class="sheet__actions">
          <button type="button" class="btn btn--big btn--attention" data-act="ack" data-focus-key="sheet-ack">${I('check')}${printed ? 'Nachträglich quittieren' : 'Quittieren'}</button>
        </div>
      </aside>`;
  };

  // Position bearbeiten (Seite 3): Größe, Extras, Menge, Notiz — genau die Felder von CreateOrderItem
  // (variant_id, option_ids, quantity, note ≤ 140). Änderungen gelten sofort, „Fertig“ schließt.
  const MAX_OPTIONS = 10; // MAX_POSITION_OPTIONS in create-order.ts
  const MAX_NOTE = 140; // MAX_POSITION_NOTE_LENGTH
  // Jedes Stück einzeln (Sirat 2026-10-18): „5 × Margherita, eine + Zwiebeln, eine + Peperoni, der Rest
  // normal“. Beim Öffnen werden alle Positionen dieses Gerichts in einzelne Stücke (Menge 1) zerlegt;
  // das Blatt bearbeitet ein Stück oder „alle“. Beim „Fertig“ fasst groupPieces gleiche Stücke wieder zu
  // einer Position zusammen. Jede Position ist ein CreateOrderItem mit eigenen option_ids und note.
  const editLine = () => D().lines.find((x) => x.id === S.lineId) ?? null;
  // Stücke einer Kombi und ungebundene Stücke desselben Gerichts sind getrennte Gruppen im Blatt.
  const pieces = () =>
    D().lines.filter((x) => x.itemId === S.group && (x.combo ?? null) === S.groupCombo);
  // Stück, dessen Werte das Blatt zeigt; bei „alle“ das erste.
  const shownPiece = () => (S.lineId === 'all' ? pieces()[0] : editLine());
  const targets = () => (S.lineId === 'all' ? pieces() : [editLine()]);
  const sameLine = (a, b) =>
    a.itemId === b.itemId &&
    a.variant === b.variant &&
    a.note.trim() === b.note.trim() &&
    a.options.length === b.options.length &&
    a.options.every((o) => b.options.includes(o)) &&
    a.without.length === b.without.length &&
    a.without.every((w) => b.without.includes(w)) &&
    choiceGroups(a).every((g) => a.choice?.[g.id] === b.choice?.[g.id]);
  const openPieces = (d, lineId) => {
    S.extraQ = '';
    S.extraOpen = false;
    const line = d.lines.find((x) => x.id === lineId);
    const bind = line.combo ?? null;
    const same = (x) => x.itemId === line.itemId && (x.combo ?? null) === bind;
    const at = d.lines.findIndex(same);
    const split = d.lines
      .filter(same)
      .flatMap((l) =>
        Array.from({ length: l.qty }, (_, i) => ({
          ...l,
          id: i === 0 ? l.id : `p${++lineSeq}`,
          qty: 1,
          options: [...l.options],
          without: [...l.without],
          choice: { ...l.choice },
        })),
      );
    d.lines = d.lines.filter((x) => !same(x));
    d.lines.splice(at, 0, ...split);
    S.group = line.itemId;
    S.groupCombo = bind;
    S.lineId = lineId;
    S.comboSnap = bind ? pieces().map(lineKey).join(';') : null;
  };
  const groupPieces = (d) => {
    const kept = [];
    d.lines = d.lines.filter((x) => {
      if (x.itemId !== S.group || (x.combo ?? null) !== S.groupCombo) return true;
      x.note = x.note.trim();
      // Stücke einer Kombi bleiben einzeln.
      const twin = S.groupCombo ? null : kept.find((k) => sameLine(k, x));
      if (!twin) {
        kept.push(x);
        return true;
      }
      twin.qty = Math.min(MAX_QUANTITY, twin.qty + 1);
      return false;
    });
    return kept[0] ?? null;
  };
  const pieceLabel = (p) => {
    const it = itemById(p.itemId);
    const extras = p.options.map((o) => `+ ${it.options.find((x) => x.id === o).name}`);
    return [
      p.variant,
      ...chosenNames(p),
      openGroup(p) ? `${openGroup(p).name} wählen` : '',
      [...p.without.map((w) => `− ${it.base.find((b) => b.id === w).name}`), ...extras].join(
        ', ',
      ) || 'normal',
      // Nur „mit Notiz“, nicht der Text: sonst baute sich das Blatt bei jedem Tastendruck neu.
      p.note.trim() ? 'mit Notiz' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  };

  // Gesamtpreis von Hand (Sirat 2026-10-18): die Annahme darf den Endbetrag immer ändern, mit Grund.
  // Die Gründe sind ein Vorschlag (mit Sirat festlegen). Im Produkt eine Ausnahme mit Protokolleintrag
  // im Kern (Beträge kommen vom Server); das Backend kennt sie noch nicht.
  const PRICE_REASONS = [
    'Reklamation',
    'Stammkunde',
    'Aktion',
    'Fehler auf der Karte',
    'Sonstiges',
  ];
  const cents2text = (c) => (c / 100).toFixed(2).replace('.', ',');
  const totalSheet = () => {
    const d = D();
    const draft = S.priceDraft;
    const fee = feeOf(d);
    const { subtotal } = totals(d);
    const now = fee
      ? `Laut Karte ${M.euro(subtotal + fee)} (Warenwert ${M.euro(subtotal)} + Liefergebühr ${M.euro(fee)}).`
      : `Laut Karte ${M.euro(subtotal)}${d.type === 'delivery' ? ' Warenwert, Liefergebühr noch offen' : ''}.`;
    return `
      <div class="scrim" data-act="total-cancel"></div>
      <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="total-now">
        <div class="sheet__head"><h2 id="sheet-title">Gesamtpreis ändern ${gapTag('Preis von Hand gibt es im Backend nicht; im Produkt eine Ausnahme mit Grund, Rolle und Eintrag im Event-Log, gerechnet vom Server.')}</h2></div>
        <p id="total-now">${now}${d.total ? ` Jetzt geändert auf ${M.euro(d.total.cents)} (${esc(d.total.reason)}).` : ''}</p>
        <div class="price__fields">
          <div class="field">
            <label class="field__label" for="total-input">Neuer Gesamtpreis (€)</label>
            <input class="field__input" id="total-input" type="text" inputmode="decimal" autocomplete="off" placeholder="${cents2text(listTotal(d))}" aria-describedby="total-hint${draft.error ? ' total-error' : ''}" />
            <p class="form__hint" id="total-hint">Das zahlt der Kunde, mit Liefergebühr.</p>
          </div>
          <div class="field">
            <label class="field__label" for="total-reason">Grund</label>
            <div class="field__box">
              <select class="field__input field__select" id="total-reason" data-focus-key="total-reason">
                <option value=""${draft.reason ? '' : ' selected'}>Bitte wählen</option>
                ${PRICE_REASONS.map((r) => `<option${draft.reason === r ? ' selected' : ''}>${r}</option>`).join('')}
              </select>
              ${I('chevron', 'icon field__chevron')}
            </div>
          </div>
          ${draft.reason === 'Sonstiges' ? '<div class="field"><label class="field__label" for="total-other">Grund in Worten</label><input class="field__input" id="total-other" type="text" maxlength="80" autocomplete="off" /></div>' : ''}
        </div>
        ${draft.error ? `<p class="blocked" id="total-error">${esc(draft.error)}</p>` : ''}
        <div class="sheet__actions">
          <button type="button" class="btn btn--primary btn--big" data-act="total-apply" data-focus-key="total-apply">Preis übernehmen</button>
          <div class="secondary">
            <button type="button" class="btn" data-act="total-cancel" data-focus-key="total-cancel">Abbrechen</button>
            ${d.total ? '<button type="button" class="btn" data-act="total-reset" data-focus-key="total-reset">Kartenpreis wiederherstellen</button>' : ''}
          </div>
        </div>
      </aside>`;
  };

  // Wortanfang wie die Artikelsuche: „sal“ trifft „Scharfe Salami“, „ami“ nicht.
  const extraHit = (name, q) =>
    !q ||
    M.normalizeSearchText(name)
      .split(/[^\p{L}\p{N}]+/u)
      .some((w) => w.startsWith(q));
  // Stand eines Extras über die Ziel-Stücke: bei „Alle“ kann er gemischt sein.
  const extraState = (id) => {
    const t = targets();
    const n = t.filter((p) => p.options.includes(id)).length;
    return n === 0 ? 'false' : n === t.length ? 'true' : 'mixed';
  };
  const extraList = () => {
    const l = shownPiece();
    const it = itemById(l.itemId);
    const st = comboStates(D());
    const t = targets();
    const q = M.normalizeSearchText(S.extraQ);
    // Gesperrt: Ein Ziel-Stück ohne dieses Extra hat schon die Höchstzahl (alles oder nichts wie im Produkt).
    const stuck = (id) => t.some((p) => !p.options.includes(id) && p.options.length >= MAX_OPTIONS);
    const full = it.options.some((o) => stuck(o.id));
    const row = (o) => {
      const state = extraState(o.id);
      const blocked = state !== 'true' && stuck(o.id);
      const have = t.filter((p) => p.options.includes(o.id)).length;
      return `<li><button type="button" class="check" role="checkbox" aria-checked="${state}"${blocked ? ' aria-disabled="true" aria-describedby="pos-extra-full"' : ''} data-act="pos-extra" data-option="${o.id}" data-focus-key="pos-x-${o.id}"><span class="check__box" aria-hidden="true">${state === 'true' ? I('check') : state === 'mixed' ? I('minus') : ''}</span><span class="check__name">${esc(o.name)}${state === 'mixed' ? ` <span class="check__part">bei ${have} von ${t.length} Stücken</span>` : ''}</span><span class="check__sum">${pieceRow(D(), l, st)?.free.has(o.id) ? '<span aria-hidden="true">inkl.</span><span class="visually-hidden">inklusive</span>' : M.euro(o.price[l.variant])}</span></button></li>`;
    };
    const hits = it.options.filter((o) => extraHit(o.name, q));
    // Gewähltes bleibt sichtbar und abwählbar, auch wenn die Suche es nicht trifft.
    const kept = q
      ? it.options.filter((o) => !hits.includes(o) && extraState(o.id) !== 'false')
      : [];
    return {
      full,
      count: q
        ? hits.length
          ? `${hits.length} von ${it.options.length} Extras`
          : `Kein Extra mit „${esc(S.extraQ.trim())}“.`
        : // Ohne Suchtext die Gesamtzahl: Das Suchfeld liest sie beim Aufklappen als Beschreibung mit.
          it.options.length === 1
          ? '1 Extra'
          : `${it.options.length} Extras`,
      html: `${hits.length ? `<ul class="checks" role="group" aria-labelledby="pos-extras">${hits.map(row).join('')}</ul>` : ''}${
        kept.length
          ? `<p class="form__hint" id="pos-extra-kept">Schon gewählt</p><ul class="checks" role="group" aria-labelledby="pos-extra-kept">${kept.map(row).join('')}</ul>`
          : ''
      }`,
    };
  };
  let lastExtras = null;
  const paintExtras = () => {
    const box = $('pos-extra-list');
    if (!box) return;
    const x = extraList();
    if (lastExtras !== x.html || !box.firstChild) {
      const focused = document.activeElement?.dataset?.focusKey;
      box.innerHTML = lastExtras = x.html;
      if (focused?.startsWith('pos-x-')) focusKey(focused);
    }
    // Zu zeigt das Feld, was gewählt ist; offen ist es selbst die Suche (Sirat 2026-11-25).
    const chosen = itemById(shownPiece().itemId)
      .options.filter((o) => extraState(o.id) !== 'false')
      .map((o) => o.name);
    const sum = chosen.length ? `${chosen.length} gewählt: ${chosen.join(', ')}` : '+ Extra hinzufügen';
    if ($('pos-extra-sum').textContent !== sum) $('pos-extra-sum').textContent = sum;
    $('pos-extra-toggle').hidden = S.extraOpen;
    $('pos-extra-open').hidden = !S.extraOpen;
    $('pos-extra-box').classList.toggle('pos-extra-field', S.extraOpen);
    $('pos-extra-body').hidden = !S.extraOpen;
    $('pos-extra-full').hidden = !x.full;
    if ($('pos-extra-count').innerHTML !== x.count) $('pos-extra-count').innerHTML = x.count;
    const q = $('pos-extra-q');
    if (q) {
      if (document.activeElement !== q) q.value = S.extraQ;
      root.querySelector('[data-act="pos-extra-clear"]').hidden = !S.extraQ;
      q.classList.toggle('pos-extra-search--clear', Boolean(S.extraQ));
    }
  };

  const lineSheet = () => {
    const l = shownPiece();
    if (!l) return '';
    const it = itemById(l.itemId);
    const list = pieces();
    const all = S.lineId === 'all';
    const index = list.indexOf(editLine()) + 1;
    const differ = all && list.some((p) => !sameLine(p, list[0]));
    // Teil einer Kombi: Menge und Entfernen nur über „Kombi lösen“; beim Ändern löst eine Änderung die Kombi auf.
    const g = S.groupCombo ? (combosOf(D()).find((x) => x.id === S.groupCombo) ?? null) : null;
    const gc = g ? comboById(g.offerId) : null;
    const st = comboStates(D());
    const inclPart = gc?.parts.find((p) => p.incl > 0 && p.fits(l));
    return `
      <div class="scrim" data-act="lineclose"></div>
      <aside class="sheet sheet--line" role="dialog" aria-modal="true" aria-labelledby="sheet-title"${g ? ' aria-describedby="pos-combo"' : ''}>
        <div class="sheet__head"><h2 id="sheet-title">${esc(it.no)} ${esc(it.name)}</h2></div>
        ${
          g
            ? `<div class="note note--info" id="pos-combo">${I('info')}<div><b>Teil der Kombi ${esc(gc.name)}</b><span>${
                g.carried
                  ? 'Eine Änderung hier löst die Kombi auf; die Preise gelten dann nach Karte.'
                  : `${inclPart ? `Je Pizza ${inclPart.incl} Belag inklusive, die billigsten zuerst; weitere mit Aufpreis. ` : ''}Entfernen geht über „Kombi lösen“ im Zettel.`
              }</span></div></div>`
            : ''
        }
        ${(it.choices ?? [])
          .map(
            (g) => `<section class="pos" aria-labelledby="pos-choice-${g.id}">
              <h3 class="form__title" id="pos-choice-${g.id}" tabindex="-1" data-focus-key="pos-choice-head-${g.id}">${esc(g.name)}</h3>
              ${l.choice?.[g.id] ? '' : `<p class="warn-note" id="pos-choice-${g.id}-open">Bitte ${esc(g.name)} wählen.</p>`}
              <div class="chips" role="radiogroup" aria-labelledby="pos-choice-${g.id}"${l.choice?.[g.id] ? '' : ` aria-describedby="pos-choice-${g.id}-open"`}>${g.options
                .map(
                  (o) =>
                    `<button type="button" class="btn" role="radio" data-act="pos-choice" data-group="${g.id}" data-option="${o.id}" data-focus-key="pos-choice-${o.id}" aria-checked="${l.choice?.[g.id] === o.id}">${l.choice?.[g.id] === o.id ? I('check') : ''}${esc(o.name)}${o.price ? ` +${M.euro(o.price)}` : ''}</button>`,
                )
                .join('')}</div>
            </section>`,
          )
          .join('')}
        <section class="pos" aria-labelledby="pos-pieces">
          <h3 class="form__title" id="pos-pieces">Stücke (${list.length})</h3>
          <ul class="pieces">
            ${list.length > 1 ? `<li><button type="button" class="piece" data-act="pos-piece" data-piece="all" data-focus-key="piece-all" aria-pressed="${all}"><b>Alle</b><span>alle ${list.length} gleich ändern</span></button></li>` : ''}
            ${list
              .map(
                (p, i) => `<li class="piece-row">
                  <button type="button" class="piece" data-act="pos-piece" data-piece="${p.id}" data-focus-key="piece-${p.id}" aria-pressed="${!all && S.lineId === p.id}"><b>${i + 1}</b><span>${esc(pieceLabel(p))}</span><span class="piece__sum">${M.euro(shownUnit(D(), p, st))}</span></button>
                  ${list.length > 1 && !g ? `<button type="button" class="btn piece__rm" data-act="pos-rm-piece" data-piece="${p.id}" data-focus-key="piece-rm-${p.id}">${I('close')}<span class="visually-hidden">Stück ${i + 1} entfernen</span></button>` : ''}
                </li>`,
              )
              .join('')}
          </ul>
          ${g ? '' : `<button type="button" class="btn" data-act="pos-add-piece" data-focus-key="pos-add-piece">${I('plus')}Noch ein Stück</button>`}
        </section>
        <p class="pos__for">${all ? `Änderungen gelten für alle ${list.length} Stück${differ ? ', auch wenn sie bisher verschieden sind' : ''}.` : `Änderungen gelten für Stück ${index}.`}</p>
        ${
          it.variants.length > 1
            ? `<section class="pos" aria-labelledby="pos-size">
                <h3 class="form__title" id="pos-size">Größe</h3>
                <div class="chips" role="group" aria-labelledby="pos-size">${it.variants
                  .map(
                    (v) =>
                      `<button type="button" class="btn" data-act="pos-size" data-variant="${esc(v.name)}" data-focus-key="pos-size-${esc(v.name)}" aria-pressed="${l.variant === v.name}">${esc(v.name)} ${M.euro(v.price)}</button>`,
                  )
                  .join('')}</div>
              </section>`
            : ''
        }
        ${
          // Extras als Kästchen-Liste mit Suche (Sirat 2026-11-22, Rückmeldung aus dem Pilot): mehrere nacheinander
          // anhaken, die Liste bleibt offen. Suchfeld und Liste stehen nicht im HTML des Blatts (paint füllt sie),
          // sonst baute jeder Tastendruck das Blatt neu.
          it.options.length
            ? `<section class="pos" aria-labelledby="pos-extras">
                <h3 class="form__title" id="pos-extras" tabindex="-1">Extras</h3>
                <div class="field__box" id="pos-extra-box">
                  <button type="button" class="field__input field__select pos-extra-toggle" id="pos-extra-toggle" data-act="pos-extra-toggle" data-focus-key="pos-extra-toggle" aria-expanded="false" aria-controls="pos-extra-body" aria-labelledby="pos-extras pos-extra-sum"><span id="pos-extra-sum"></span></button>
                  ${I('chevron', 'icon field__chevron')}
                  <span class="pos-extra-open" id="pos-extra-open" hidden>
                    ${I('search')}
                    <label class="visually-hidden" for="pos-extra-q">Extra suchen</label>
                    <input class="field__input pos-extra-search" id="pos-extra-q" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Extra suchen, z. B. Sala" data-focus-key="pos-extra-q" aria-describedby="pos-extra-count" aria-controls="pos-extra-body">
                    <span class="pos-extra-acts">
                      <button type="button" class="btn pos-extra-act" data-act="pos-extra-clear" data-focus-key="pos-extra-clear" hidden>${I('close')}<span class="visually-hidden">Suche leeren</span></button>
                      <button type="button" class="btn pos-extra-act pos-extra-close" data-act="pos-extra-toggle" data-focus-key="pos-extra-close" aria-expanded="true" aria-controls="pos-extra-body">${I('chevron', 'icon')}<span class="visually-hidden">Extras zuklappen</span></button>
                    </span>
                  </span>
                </div>
                <div id="pos-extra-body" hidden>
                <p class="blocked" id="pos-extra-full" hidden>Höchstens ${MAX_OPTIONS} Extras je Position.</p>
                <p class="form__hint" id="pos-extra-count" role="status"></p>
                <div id="pos-extra-list"></div>
                <p class="form__hint" id="pos-extras-hint">Aufpreis für ${l.variant ? `„${esc(l.variant)}“` : 'dieses Gericht'}.</p>
                </div>
              </section>`
            : ''
        }
        ${
          // „Ohne“: Zutaten des Gerichts weglassen. Der Ausgleich je Gericht und Zutat gleicht hinzugefügte
          // Extras aus (ADR 0049); im Produkt nennt ihn die Rechnung des Servers.
          it.base.length
            ? (() => {
                const gone = it.base.filter((b) => l.without.includes(b.id));
                const left = it.base.filter((b) => !l.without.includes(b.id));
                const worth = (b) => (b.credit ? M.euro(b.credit) : null);
                const credit = creditCents(l);
                return `<section class="pos" aria-labelledby="pos-without">
                <h3 class="form__title" id="pos-without">Ohne</h3>
                ${
                  gone.length
                    ? `<ul class="pos__extras pos__extras--without" aria-label="Weggelassen">${gone
                        .map(
                          (b) =>
                            `<li><span class="pos__extra-name">− ${esc(b.name)}</span><span>${worth(b) ? `Ausgleich bis ${worth(b)}` : 'ohne Ausgleich'}</span><button type="button" class="btn" data-act="pos-without-rm" data-base="${b.id}" data-focus-key="pos-wrm-${b.id}">${I('close')}<span class="visually-hidden">ohne ${esc(b.name)} zurücknehmen</span></button></li>`,
                        )
                        .join('')}</ul>`
                    : ''
                }
                ${
                  left.length
                    ? `<div class="field__box">
                        <select class="field__input field__select" id="pos-without-add" data-focus-key="pos-without-add" aria-labelledby="pos-without" aria-describedby="pos-without-hint">
                          <option value="" selected>− Zutat weglassen</option>
                          ${left.map((b) => `<option value="${b.id}">− ${esc(b.name)}${worth(b) ? ` · Ausgleich bis ${worth(b)}` : ''}</option>`).join('')}
                        </select>
                        ${I('chevron', 'icon field__chevron')}
                      </div>`
                    : ''
                }
                <p class="form__hint" id="pos-without-hint">${
                  credit
                    ? `Ausgleich: −${M.euro(credit)}. Weggelassenes gleicht hinzugefügte Extras aus.`
                    : 'Weglassen allein macht nicht billiger; es gleicht nur Extras aus (z. B. ohne Champignons, dafür Zwiebeln).'
                }</p>
              </section>`;
              })()
            : ''
        }
        <section class="pos">
          <label class="form__title" for="pos-note">Notiz <span class="field__opt">· freiwillig</span></label>
          <textarea class="field__input field__input--area" id="pos-note" maxlength="${MAX_NOTE}" rows="2" placeholder="${it.cat === 'pizza' ? 'z. B. halb Salami, halb Funghi' : 'z. B. extra scharf'}" aria-describedby="pos-note-count"></textarea>
          <p class="field__hint" id="pos-note-count"></p>
        </section>
        <p class="pos__price"><span>${list.length} Stück${g && !st.rejected ? ' in der Kombi' : ''}</span><b>${M.euro(list.reduce((a, p) => a + shownUnit(D(), p, st), 0))}</b></p>
        <div class="sheet__actions">
          <button type="button" class="btn btn--primary btn--big" data-act="lineclose" data-focus-key="pos-done">Fertig</button>
          ${g ? '' : `<div class="secondary"><button type="button" class="btn" data-act="pos-remove" data-focus-key="pos-remove">${I('trash')}${list.length > 1 ? `Alle ${list.length} entfernen` : 'Position entfernen'}</button></div>`}
        </div>
      </aside>`;
  };

  const overlay = () =>
    S.sheet === 'confirm'
      ? confirmSheet()
      : S.sheet === 'ki'
        ? kiSheet()
        : S.sheet === 'empty'
          ? emptySheet()
          : S.sheet === 'line'
            ? lineSheet()
            : S.sheet === 'total'
              ? totalSheet()
              : S.sheet === 'reprint'
                ? reprintSheet()
                : '';

  // ---------- Gerüst, einmal gezeichnet ----------

  const root = document.getElementById('app');
  root.innerHTML = `
    ${A.banner()}
    <header class="top" id="r-head"></header>
    <div id="r-notes"></div>
    <main class="order" id="r-main">
      <section class="entry" aria-label="Eingabe">
        <div class="entry__top" id="r-top"></div>
        <div class="panel" id="panel-items" role="tabpanel" aria-labelledby="tab-items">
          <div class="search">
            <label class="field__label" for="q">Artikel · Nummer oder Name</label>
            <div class="search__box">
              ${I('search')}
              <input id="q" class="search__input" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="z. B. 23 oder Salami" />
              <button type="button" class="btn search__clear" data-act="clear" data-focus-key="clear" hidden>${I('close')}<span class="visually-hidden">Suche leeren</span></button>
            </div>
          </div>
          <div class="results" id="r-results"></div>
        </div>
        <div class="panel" id="panel-customer" role="tabpanel" aria-labelledby="tab-customer" hidden></div>
      </section>
      <aside class="ticket" id="r-ticket" aria-labelledby="ticket-title">
        <div class="ticket__head" id="r-ticket-head"></div>
        <div class="field ticket__phone" id="r-phone">
          <label class="field__label" for="t-phone">Rufnummer</label>
          <div class="field__box">
            <input class="field__input" id="t-phone" type="tel" inputmode="tel" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="t-phone-sug" autocomplete="off" data-field="phone" placeholder="ohne Vorwahl, z. B. 23125 017" aria-describedby="known-phone warn-phone" />
            <ul class="sug sug--stack" id="t-phone-sug" role="listbox" aria-label="Gemerkter Kunde" hidden></ul>
          </div>
          <p class="field__hint" id="known-phone"></p>
          <p class="warn-note" id="warn-phone"></p>
        </div>
        <div class="ticket__rest" id="r-ticket-rest"></div>
      </aside>
    </main>
    <div class="done-wrap" id="r-done" hidden></div>
    <div id="r-ki"></div>
    <div class="mbar" id="r-bar"></div>
    <div id="r-overlay"></div>
    <div id="r-toast"></div>`;

  // Feste Live-Region außerhalb von #app, damit Ansagen beim Neuzeichnen nicht verloren gehen.
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.className = 'visually-hidden';
  root.after(live);
  // Mehrere Ansagen aus einem Tipp („Pommes entfernt“ und „unter Mindestwert“) kommen gemeinsam an.
  let pendingSay = [];
  const announce = (msg) => {
    pendingSay.push(msg);
    if (pendingSay.length > 1) return;
    live.textContent = '';
    requestAnimationFrame(() => {
      live.textContent = pendingSay.join(' ');
      pendingSay = [];
    });
  };

  const $ = (id) => document.getElementById(id);
  const input = $('q');
  input.value = D().q;
  const focusKey = (key) => root.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
  // Eingabefeld, bei dem auf dem Gerät die Bildschirmtastatur offen ist.
  // Gemerkter Kunde unter der Rufnummer (Sirat 2026-10-18): nur bei genauem Treffer auf die ganze Nummer,
  // höchstens einer (ADR 0066 F8). Antippen füllt Name und Adresse. Wirkt in jedem Schritt, weil die
  // Rufnummer oben im Zettel steht.
  const updatePhone = (d) => {
    const phone = $('t-phone');
    const sugs = d.psug.open ? M.customerSuggestions(d.cust.phone) : [];
    $('t-phone-sug').hidden = !sugs.length;
    phone.setAttribute('aria-expanded', String(sugs.length > 0));
    if (d.psug.active >= 0 && sugs[d.psug.active])
      phone.setAttribute('aria-activedescendant', `psug-${d.psug.active}`);
    else phone.removeAttribute('aria-activedescendant');
    setPart(
      't-phone-sug',
      sugs
        .map(
          (c, i) =>
            `<li class="sug__opt" role="option" id="psug-${i}" data-act="psug" data-i="${i}" aria-selected="${i === d.psug.active}"><b>${esc(window.fluvoPhone(c.phone))} · ${esc(c.name)}</b><span>${esc(`${c.street} ${c.house}`.trim())}${c.place ? `, ${esc(M.placeById(c.place)?.name ?? '')}` : ''}</span></li>`,
        )
        .join(''),
    );
    setPart(
      'known-phone',
      d.known
        ? `${I('check')}Bekannter Kunde: ${d.type === 'delivery' ? 'Name und Adresse' : 'Name'} übernommen.`
        : sugs.length
          ? `Gemerkten Kunden antippen, um ${d.type === 'delivery' ? 'Name und Adresse' : 'den Namen'} zu übernehmen. ${gapTag('Kundeneinträge und die Suche nach Rufnummer fehlen im Backend (FA-02, Weg B).')}`
          : d.psug.open && /\d/.test(d.cust.phone)
            ? 'Ist die Rufnummer vollständig, erscheint ein gemerkter Kunde.'
            : '',
    );
  };

  const isField = (el) =>
    Boolean(el?.matches?.('textarea, input:not([type=button]):not([type=checkbox])'));

  let lastNotes = null;
  let lastKi = null;
  const paint = () => {
    const focused = document.activeElement?.dataset?.focusKey;
    const d = D();
    $('r-head').innerHTML = header();
    // Hinweise nur bei Änderung neu schreiben: ein frischer role="alert"-Knoten würde sonst bei jedem
    // Tastendruck neu vorgelesen (a11y-Prüfung). Die KI-Leiste ebenso, sonst springt der Fokus heraus.
    const n = notes();
    if (n !== lastNotes) $('r-notes').innerHTML = lastNotes = n;
    const k = kiBar();
    if (k !== lastKi) $('r-ki').innerHTML = lastKi = k;
    root.classList.toggle('has-ki', Boolean(k));
    $('r-top').innerHTML = entryTop();
    $('panel-items').hidden = d.step !== 'items';
    const tabs = Boolean(root.querySelector('#tab-items'));
    for (const [id, label] of [
      ['panel-items', 'Artikel'],
      ['panel-customer', 'Adresse'],
    ]) {
      const el = $(id);
      el.setAttribute('role', tabs ? 'tabpanel' : 'region');
      if (tabs) {
        el.setAttribute('aria-labelledby', id === 'panel-items' ? 'tab-items' : 'tab-customer');
        el.removeAttribute('aria-label');
      } else {
        el.removeAttribute('aria-labelledby');
        el.setAttribute('aria-label', label);
      }
    }
    // Ändern: Wechsel über oder unter den Mindestbestellwert ansagen (die Warnung sperrt nicht).
    if (d.amend && d.status !== 'created') {
      const below = Boolean(belowMin(d));
      if (lastBelow !== null && below !== lastBelow)
        announce(
          below
            ? 'Jetzt unter dem Mindestbestellwert. Speichern geht trotzdem.'
            : 'Mindestbestellwert wieder erreicht.',
        );
      lastBelow = below;
    }
    // Lehnt der Server eine Kombi ab (oder gilt sie wieder), einmal beim Wechsel ansagen, nicht bei jedem Zeichnen.
    if (d.status !== 'created') {
      const { rejected, verdicts } = comboStates(d);
      const key = `${d.id}|${rejected ? `${rejected.id}|${verdicts.get(rejected.id).error}` : ''}`;
      const [prevDraft, prevGroup] = (lastComboErr ?? '').split('|');
      if (lastComboErr !== null && prevDraft === d.id && key !== lastComboErr) {
        const back = combosOf(d).find((g) => g.id === prevGroup);
        if (rejected)
          announce(comboCore(d, rejected, verdicts.get(rejected.id).error));
        else if (back) announce(`Kombi ${comboById(back.offerId).name} gilt wieder.`);
      }
      lastComboErr = key;
    }
    $('panel-customer').hidden = d.step !== 'customer';
    const custKey = d.step === 'customer' ? `${d.id}:${d.type}` : null;
    if (custKey !== lastCustKey) {
      $('panel-customer').innerHTML = custKey
        ? d.amend
          ? amendAddressForm(d)
          : d.type === 'delivery'
            ? customerForm(d)
            : pickupForm(d)
        : '';
      lastCustKey = custKey;
      partCache.clear();
    }
    if (custKey && d.type === 'delivery') updateCustomer(d);
    if (custKey && d.type !== 'delivery') updatePickup(d);
    const done = d.status === 'created';
    $('r-main').hidden = done;
    $('r-done').hidden = !done;
    $('r-done').innerHTML = done ? (d.amend ? amendDoneView(d) : doneView(d)) : '';
    $('r-bar').style.display = done ? 'none' : '';
    $('r-results').innerHTML = results();
    $('r-ticket-head').innerHTML = ticketHead();
    $('r-ticket-rest').innerHTML = ticket();
    // Mitnehmen: Gast am Tresen, kein Anruf, keine Rufnummer (FA-05 1b).
    $('r-phone').hidden = d.type === 'takeaway' || Boolean(d.amend);
    if (document.activeElement !== $('t-phone')) $('t-phone').value = d.cust.phone;
    updatePhone(d);
    $('warn-phone').textContent =
      d.warned && !d.cust.phone.trim() && d.step === 'customer' ? EMPTY_TEXT.phone[1] : '';
    $('r-bar').innerHTML = d.step === 'customer' ? barCustomer() : bar();
    // Blatt nur bei Änderung neu bauen: sonst verlöre die Notiz beim Tippen Cursor und Tastatur.
    const ov = overlay();
    if (ov !== lastOverlay) $('r-overlay').innerHTML = lastOverlay = ov;
    const line = S.sheet === 'line' ? shownPiece() : null;
    if (line) {
      paintExtras();
      const note = $('pos-note');
      // Wechselt das gewählte Stück, zeigt die Notiz dessen Text, auch wenn sie den Fokus hat.
      if (document.activeElement !== note || note.dataset.piece !== S.lineId)
        note.value = line.note;
      note.dataset.piece = S.lineId;
      $('pos-note-count').textContent = `${line.note.length} von ${MAX_NOTE} Zeichen`;
    }
    // Preisfelder stehen nicht im HTML (sonst baute jeder Tastendruck das Blatt neu).
    if (S.sheet === 'total')
      for (const [id, key] of [
        ['total-input', 'text'],
        ['total-other', 'other'],
      ]) {
        const el = $(id);
        if (el && document.activeElement !== el) el.value = S.priceDraft[key];
      }
    $('r-toast').innerHTML = S.toast
      ? `<div class="toast" aria-hidden="true">${esc(S.toast)}</div>`
      : '';
    root.querySelector('.search__clear').hidden = !d.q;
    // Hinter dem Blatt wird nicht bedient.
    for (const el of [$('r-head'), $('r-notes'), $('r-main'), $('r-done'), $('r-ki'), $('r-bar')])
      el.inert = Boolean(S.sheet);
    if (focused) focusKey(focused);
    // Ein abgehaktes Extra kann aus der Liste fallen (unter „Schon gewählt“): Der Fokus geht dann auf die Überschrift.
    if (focused?.startsWith('pos-x-') && document.activeElement?.dataset?.focusKey !== focused)
      $('pos-extras')?.focus();
    syncSheetHistory();
    // Hat der Server abgelehnt, steht die betroffene Position sichtbar im Zettel, auch wenn er scrollt.
    if (d.serverError) root.querySelector('.cart__off')?.scrollIntoView({ block: 'nearest' });
  };
  let lastCustKey = null;
  let lastOverlay = null;
  let lastBelow = null;
  let lastComboErr = null;

  let toastTimer;
  const toast = (msg) => {
    S.toast = msg;
    announce(msg);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      S.toast = null;
      paint();
    }, 4000);
  };

  // Restzeit der KI-Bestellung: nur Zahl und Balken anfassen, damit Fokus und Eingabe stehen bleiben.
  if (S.ki) {
    announce(
      `Neue KI-Bestellung ${S.ki.no}. Quittieren, sonst druckt der Bon in ${mmss(S.ki.left)} von selbst.`,
    );
    const tick = setInterval(() => {
      const k = S.ki;
      if (k.acked) return clearInterval(tick);
      k.left -= 1;
      if (k.left <= 0) {
        clearInterval(tick);
        paint();
        announce(`Bestellung ${k.no} wurde ohne Quittung gedruckt.`);
        return;
      }
      for (const t of root.querySelectorAll('.kibar__time')) t.textContent = kiTime(k);
      const fill = root.querySelector('.kibar__bar span');
      if (fill) fill.style.width = `${Math.round((k.left / ACK_SECONDS) * 100)}%`;
    }, 1000);
  }

  const clearSearch = () => {
    D().q = '';
    D().blocked = null;
    input.value = '';
    paint();
    input.focus();
    announce('Suche geleert');
  };

  const switchDraft = (id) => {
    S.active = id;
    input.value = D().q;
    paint();
    focusKey(`draft-${id}`);
    announce(`${draftLabel(D())}`);
  };

  let hitTimer;
  input.addEventListener('input', () => {
    D().q = input.value;
    D().blocked = null;
    paint();
    clearTimeout(hitTimer);
    hitTimer = setTimeout(() => {
      const q = D().q.trim();
      if (q) announce(M.search(q).length ? `${M.search(q).length} Treffer` : 'Kein Treffer');
    }, 600);
  });
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === 'ArrowDown') && D().q.trim()) {
      const firstHit = root.querySelector('#r-results .item__acts .btn');
      if (firstHit) {
        e.preventDefault();
        firstHit.focus();
      }
    }
    if (e.key === 'Escape' && D().q) {
      e.preventDefault();
      e.stopPropagation();
      clearSearch();
    }
  });

  const closeSheet = (focusTo) => {
    S.sheet = null;
    paint();
    if (focusTo) focusKey(focusTo);
  };

  // Ein Tipp irgendwo aufs Feld öffnet die Auswahl des Geräts, nicht nur das kleine Symbol. Geht das nicht,
  // bleibt das Feld zum Tippen.
  root.addEventListener('click', (e) => {
    if (!e.target.matches?.('[data-pre]')) return;
    try {
      e.target.showPicker();
    } catch {
      /* Browser ohne showPicker */
    }
  });
  root.addEventListener('change', (e) => {
    if (e.target.dataset?.pre) announce(`${whenText(D())}. ${preStatus(D()).title}`);
  });
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const { act } = el.dataset;
    const d = D();

    if (d.amend && (act === 'overview' || act === 'cancel')) {
      // Unverändert oder abgelehnt: einfach zurück; sonst fragen, bevor die Änderung verloren geht.
      if (d.status === 'created' || d.amend.status === 'rejected' || amendSig(d) === d.amend.base) {
        location.href = OVERVIEW;
        return;
      }
      S.sheet = 'confirm';
      paint();
      focusKey('keep');
      return;
    }
    if (d.amend && act === 'create') {
      saveAmend(d);
      return;
    }
    if (act === 'reprint') {
      d.amend.reprint = el.dataset.val;
      S.sheet = null;
      paint();
      $('done-title').focus();
      announce(
        d.amend.reprint === 'printed'
          ? 'Fahrer-Bon wird neu gedruckt.'
          : 'Fahrer anders informiert, protokolliert.',
      );
      return;
    }
    if (act === 'afinish') {
      location.href = `${OVERVIEW}${OVERVIEW.includes('?') ? '&' : '?'}msg=${encodeURIComponent(el.dataset.msg)}`;
      return;
    }
    if (act === 'overview') {
      keepDrafts();
      location.href = OVERVIEW;
      return;
    } else if (act === 'draft') {
      switchDraft(el.dataset.draft);
      return;
    } else if (act === 'newdraft') {
      if (S.drafts.length >= MAX_DRAFTS) {
        toast(`Höchstens ${MAX_DRAFTS} offene Eingaben. Erst eine anlegen oder abbrechen.`);
      } else {
        const nd = newDraft('delivery');
        S.drafts.push(nd);
        S.active = nd.id;
        input.value = '';
        paint();
        input.focus();
        announce('Neue Bestellung, Lieferung. Bestellart oben umstellbar.');
        return;
      }
    } else if (act === 'type') {
      d.type = el.dataset.type;
      announce(`Bestellart ${type().label}`);
    } else if (act === 'step') {
      if (el.dataset.step === 'customer' && openWhy(d)) {
        announce(openWhy(d));
        return;
      }
      d.step = el.dataset.step;
      paint();
      if (el.getAttribute('role') === 'tab') focusKey(`tab-${d.step}`);
      // „Weiter“ beendet das Tippen (Tastatur zu): Fokus auf die Überschrift, nicht ins erste Feld.
      else if (d.step === 'customer') $('panel-customer').querySelector('h2').focus();
      else focusKey('tab-items');
      return;
    } else if (act === 'moreitems') {
      d.step = 'items';
      paint();
      input.focus();
      return;
    } else if (act === 'psug') {
      pickCustomer(d, Number(el.dataset.i));
      return;
    } else if (act === 'sug') {
      pickStreet(d, Number(el.dataset.i));
      return;
    } else if (act === 'when') {
      d.cust.when = el.dataset.val;
      announce(d.cust.when === 'preorder' ? `Vorbestellung. ${preStatus(d).title}` : 'Dauer');
    } else if (act === 'time') {
      d.cust.minutes = Number(el.dataset.min);
      announce(
        `${d.type === 'delivery' ? 'Lieferzeit' : 'Abholzeit'} ${M.minutesLabel(d.cust.minutes)}`,
      );
    } else if (act === 'remember') {
      d.cust.remember = el.dataset.val;
      announce(d.cust.remember === 'ja' ? 'Wird gemerkt' : 'Wird nicht gemerkt');
    } else if (act === 'topickup') {
      d.type = 'pickup';
      announce('Bestellart Abholung');
    } else if (act === 'gap') {
      toast(GAPS[el.dataset.gap]);
    } else if (act === 'combo-pick') {
      // Eine Ansage je Aktion, ohne Betrag; der Fokus geht auf „Kombi lösen“ der neuen Gruppe (der Knopf „Wählen“
      // verschwindet mit dem Vorschlag).
      if (Date.now() < comboBusyUntil) return;
      const s = suggestions(d)[Number(el.dataset.sug)];
      if (!s) return;
      const split = splitText(d, s);
      const gid = pickCombo(d, s);
      d.comboMore = false;
      comboBusyUntil = Date.now() + COMBO_PICK_PAUSE_MS;
      setTimeout(paint, COMBO_PICK_PAUSE_MS);
      paint();
      focusKey(`combo-release-${gid}`);
      announce(`Kombi ${s.offer.name} gewählt.${split ? ` ${split} in der Kombi.` : ''}`);
      return;
    } else if (act === 'combo-release') {
      const g = combosOf(d).find((x) => x.id === el.dataset.combo);
      const offerId = g.offerId;
      const name = releaseCombo(d, g.id);
      // Gilt die Kombi noch, steht sie wieder als Vorschlag da: Fokus auf das „Wählen“ derselben Kombi (die
      // weiteren Vorschläge klappen dafür auf), sonst auf den Zettel.
      const at = suggestions(d).findIndex((s) => s.offer.id === offerId);
      if (at > 0) d.comboMore = true;
      paint();
      if (at >= 0) focusKey(`combo-pick-${offerId}`);
      else $('ticket-title').focus();
      announce(`Kombi ${name} gelöst. Preise nach Karte.`);
      return;
    } else if (act === 'combo-more') {
      d.comboMore = !d.comboMore;
    } else if (act === 'tocombo') {
      // Merker in der Leiste (Handy): zur Vorschlagszeile, Fokus auf das erste „Wählen“.
      const hint = $('combo-hint');
      if (!hint) return;
      hint.scrollIntoView({ block: 'center' });
      hint.querySelector('[data-act="combo-pick"]')?.focus({ preventScroll: true });
      return;
    } else if (act === 'create') {
      const why = blockReason(d);
      if (why) {
        announce(why);
        // Abgelehnte Kombi: dorthin, wo sie sich lösen oder anpassen lässt (wie bei der fehlenden Zone).
        const rejected = why === comboBlock(d) ? comboStates(d).rejected : null;
        if (rejected) {
          const release = root.querySelector(`[data-focus-key="combo-release-${rejected.id}"]`);
          release?.scrollIntoView({ block: 'center' });
          release?.focus({ preventScroll: true });
        } else if (!d.lines.length) focusKey('tab-items');
        else if (why === timeBlock(d)) $('g-zeit').scrollIntoView({ block: 'center' });
        else if (why === PLACE_MISSING) {
          d.warned = true;
          paint();
          $('f-place').focus();
          // Am Handy läge der Satz sonst unter der festen Leiste.
          $('err-place').scrollIntoView({ block: 'center' });
        }
        return;
      }
      // Leeres und Annahmestopp nennen, nicht sperren: Hinweis-Blatt mit „Trotzdem anlegen“.
      if (empties(d).length || stopApplies(d)) {
        S.sheet = 'empty';
        paint();
        focusKey('create-anyway');
        return;
      }
      createOrder(d);
      paint();
      $('done-title').focus();
      announce(`Bestellung ${d.orderNo} angelegt. Bon wird gedruckt.`);
      return;
    } else if (act === 'create-anyway') {
      S.sheet = null;
      createOrder(d);
      paint();
      $('done-title').focus();
      announce(`Bestellung ${d.orderNo} angelegt. Bon wird gedruckt.`);
      return;
    } else if (act === 'fill') {
      backToFill(d);
      return;
    } else if (act === 'done') {
      closeDraft();
      return;
    } else if (act === 'cat') {
      d.cat = el.dataset.cat;
      d.blocked = null;
      const name = M.categories.find((c) => c.id === d.cat).name;
      announce(`${name}, ${M.items.filter((i) => i.cat === d.cat).length} Artikel`);
    } else if (act === 'showcat') {
      d.cat = el.dataset.cat;
      d.q = '';
      d.blocked = null;
      input.value = '';
      paint();
      focusKey(`cat-${d.cat}`);
      return;
    } else if (act === 'add') {
      const it = itemById(el.dataset.item);
      const variant = el.dataset.variant;
      const fits =
        d.lines.length < MAX_POSITIONS ||
        d.lines.some(
          (l) =>
            !l.combo &&
            l.itemId === it.id &&
            l.variant === variant &&
            !l.options.length &&
            !l.without.length &&
            !l.note,
        );
      if (!it.available) {
        d.blocked = it.id;
        announce(`${it.name} ist momentan aus. Eine Alternative anbieten.`);
      } else if (!fits) {
        toast(`Höchstens ${MAX_POSITIONS} Positionen je Bestellung.`);
      } else {
        const line = addLine(d, it.id, variant);
        d.blocked = null;
        if ((it.choices ?? []).length) {
          S.sheet = 'line';
          openPieces(d, line.id);
          paint();
          // Fokus auf die Überschrift der Wahl, nicht auf die erste Option: Eine zweite Leertaste wählt so nichts.
          focusKey(`pos-choice-head-${it.choices[0].id}`);
          announce(`${lineName(line)} aufgenommen. Bitte ${it.choices[0].name} wählen.`);
          return;
        }
        const { count, subtotal } = totals();
        announce(`${lineName(line)} aufgenommen. ${articles(count)}, ${M.euro(subtotal)}.`);
        if (d.q.trim()) {
          // Treffer bleiben stehen (zweiter Tipp, andere Größe); wer weitertippt, ersetzt die Suche.
          paint();
          input.focus();
          input.select();
          return;
        }
      }
    } else if (act === 'inc' || act === 'dec') {
      const l = d.lines.find((x) => x.id === el.dataset.line);
      if (act === 'inc') {
        l.qty = Math.min(MAX_QUANTITY, l.qty + 1);
        announce(l.qty === MAX_QUANTITY ? `Menge ${l.qty}, mehr geht nicht` : `Menge ${l.qty}`);
      } else if (l.qty > 1) {
        l.qty -= 1;
        announce(`Menge ${l.qty}`);
      } else {
        d.lines = d.lines.filter((x) => x !== l);
        if (!d.lines.some((x) => !itemById(x.itemId).available)) d.serverError = null;
        announce(`${lineName(l)} entfernt.`);
        paint();
        // Beim Tippen bleibt der Fokus im Feld; sonst fiele er mit der Zeile weg.
        if (!isField(document.activeElement)) $('ticket-title').focus();
        return;
      }
    } else if (act === 'edit') {
      S.sheet = 'line';
      openPieces(d, el.dataset.line);
      paint();
      focusKey(`piece-${S.lineId}`);
      return;
    } else if (act === 'total-open') {
      if (el.getAttribute('aria-disabled') === 'true') {
        announce(A.WHY);
        return;
      }
      const reason = d.total?.reason ?? '';
      const known = !reason || PRICE_REASONS.includes(reason);
      S.priceDraft = {
        text: d.total ? cents2text(d.total.cents) : '',
        reason: known ? reason : 'Sonstiges',
        other: known ? '' : reason,
        error: null,
      };
      S.sheet = 'total';
      paint();
      $('total-input').focus();
      return;
    } else if (act === 'total-cancel') {
      closeTotal();
      return;
    } else if (act === 'total-reset') {
      d.total = null;
      announce(`Kartenpreis ${M.euro(listTotal(d))}`);
      closeTotal();
      return;
    } else if (act === 'total-apply') {
      const dr = S.priceDraft;
      const n = Number(dr.text.replace(/[€\s]/g, '').replace(',', '.'));
      const reason = dr.reason === 'Sonstiges' ? dr.other.trim() : dr.reason;
      if (!dr.text.trim() || !Number.isFinite(n) || n < 0 || n > 9999.99)
        dr.error = 'Bitte einen Preis eingeben, z. B. 20,00.';
      else if (!reason)
        dr.error =
          dr.reason === 'Sonstiges'
            ? 'Bitte den Grund in Worten eingeben.'
            : 'Bitte einen Grund wählen.';
      else {
        d.total = { cents: Math.round(n * 100), reason };
        announce(`Gesamtpreis ${M.euro(d.total.cents)}, Grund ${reason}`);
        closeTotal();
        return;
      }
      announce(dr.error);
      paint();
      $('total-input').focus();
      return;
    } else if (act === 'pos-piece') {
      S.lineId = el.dataset.piece;
      announce(S.lineId === 'all' ? 'Alle Stücke' : `Stück ${pieces().indexOf(editLine()) + 1}`);
    } else if (act === 'pos-add-piece') {
      // Neues Stück wie das gezeigte, aber ohne Extras und Notiz („normal“).
      const list = pieces();
      if (list.length >= MAX_QUANTITY) {
        toast(`Höchstens ${MAX_QUANTITY} Stück.`);
      } else {
        const piece = {
          ...shownPiece(),
          id: `p${++lineSeq}`,
          qty: 1,
          options: [],
          without: [],
          // Ein neues Stück erbt die Wahl nicht: Sie wird für jedes Stück getroffen (ADR 0055).
          choice: {},
          note: '',
        };
        d.lines.splice(d.lines.indexOf(list[list.length - 1]) + 1, 0, piece);
        S.lineId = piece.id;
        announce(`Stück ${list.length + 1} dazu`);
      }
    } else if (act === 'pos-rm-piece') {
      const gone = d.lines.find((x) => x.id === el.dataset.piece);
      d.lines = d.lines.filter((x) => x !== gone);
      if (S.lineId === gone.id || pieces().length === 1) S.lineId = pieces()[0].id;
      announce('Stück entfernt');
      paint();
      focusKey(`piece-${S.lineId}`);
      return;
    } else if (act === 'pos-choice') {
      const g = (itemById(S.group).choices ?? []).find((x) => x.id === el.dataset.group);
      for (const p of targets()) p.choice = { ...p.choice, [g.id]: el.dataset.option };
      announce(`${g.options.find((o) => o.id === el.dataset.option).name}, ${M.euro(unitCents(shownPiece()))}`);
    } else if (act === 'pos-size') {
      for (const p of targets()) p.variant = el.dataset.variant;
      announce(`Größe ${el.dataset.variant}, ${M.euro(unitCents(shownPiece()))}`);
    } else if (act === 'pos-extra-toggle') {
      S.extraOpen = !S.extraOpen;
      if (!S.extraOpen) S.extraQ = '';
      paint();
      // Offen landet der Fokus im Feld: aufklappen und gleich tippen. Zu geht er zurück auf den Knopf.
      if (S.extraOpen) $('pos-extra-q')?.focus();
      else {
        $('pos-extra-q').value = '';
        $('pos-extra-toggle')?.focus();
      }
      return;
    } else if (act === 'pos-extra-clear') {
      S.extraQ = '';
      paint();
      $('pos-extra-q').value = '';
      $('pos-extra-q').focus();
      return;
    } else if (act === 'pos-extra') {
      // Kästchen: anhaken oder abhaken; bei „alle“ gleicht ein Tipp auf einen gemischten Stand alle an.
      const id = el.dataset.option;
      const it = itemById(S.group);
      const name = it.options.find((o) => o.id === id).name;
      if (el.getAttribute('aria-disabled') === 'true') {
        announce(`Höchstens ${MAX_OPTIONS} Extras je Position. ${name} nicht dazu.`);
        return;
      }
      if (extraState(id) === 'true') {
        for (const p of targets()) p.options = p.options.filter((x) => x !== id);
        announce(`${name} entfernt`);
      } else {
        // Alles oder nichts wie im Produkt: Hat ein Ziel-Stück schon die Höchstzahl, ändert sich keins.
        const at = pieces().findIndex(
          (p) => targets().includes(p) && !p.options.includes(id) && p.options.length >= MAX_OPTIONS,
        );
        if (at >= 0) {
          announce(`Stück ${at + 1} hat schon ${MAX_OPTIONS} Extras. Nichts geändert.`);
          return;
        }
        // Reihenfolge wie auf der Karte, damit Bon und Zettel gleich lesen.
        const order = it.options.map((o) => o.id);
        for (const p of targets())
          if (!p.options.includes(id))
            p.options = [...p.options, id].sort((a, b) => order.indexOf(a) - order.indexOf(b));
        announce(`${name} dazu`);
      }
    } else if (act === 'pos-without-rm') {
      const id = el.dataset.base;
      for (const p of targets()) p.without = p.without.filter((x) => x !== id);
      announce(`${itemById(S.group).base.find((b) => b.id === id).name} wieder dabei`);
    } else if (act === 'pos-remove') {
      const gone = pieces();
      d.lines = d.lines.filter((x) => !gone.includes(x));
      if (!d.lines.some((x) => !itemById(x.itemId).available)) d.serverError = null;
      S.sheet = null;
      paint();
      $('ticket-title').focus();
      announce(
        `${gone.length === 1 ? lineName(gone[0]) : `${gone.length} × ${itemById(S.group).name}`} entfernt.`,
      );
      return;
    } else if (act === 'lineclose') {
      closeLine();
      return;
    } else if (act === 'clear') {
      clearSearch();
      return;
    } else if (act === 'toticket') {
      $('r-ticket').scrollIntoView({ block: 'start' });
      $('ticket-title').focus({ preventScroll: true });
      return;
    } else if (act === 'cancel') {
      if (d.lines.length) {
        S.sheet = 'confirm';
        paint();
        focusKey('keep');
        return;
      }
      discard();
      return;
    } else if (act === 'keep') {
      closeSheet('cancel');
      return;
    } else if (act === 'discard') {
      S.sheet = null;
      discard();
      return;
    } else if (act === 'ack') {
      S.ki.acked = true;
      S.sheet = null;
      toast(`Bestellung ${S.ki.no} quittiert. Bon wird gedruckt.`);
      paint();
      if (!isField(document.activeElement)) $('ticket-title').focus();
      return;
    } else if (act === 'kiview') {
      S.sheet = 'ki';
      paint();
      focusKey('close');
      return;
    } else if (act === 'close') {
      closeSheet(S.ki && !S.ki.acked ? 'kiview' : null);
      return;
    }
    paint();
  });

  // Position fertig: Notiz trimmen (leer = keine Notiz, wie im Schema), Fokus zurück auf die Zeile.
  // Beim Ändern löst eine Änderung an einem Teil einer übernommenen Kombi die Kombi auf (Sirat 2026-11-20): eine
  // Teilübernahme geht nie an den Server, die Teile rechnen dann nach Karte.
  function closeLine() {
    S.sheet = null;
    const d = D();
    const g = S.groupCombo ? combosOf(d).find((x) => x.id === S.groupCombo) : null;
    const touched = Boolean(g?.carried) && pieces().map(lineKey).join(';') !== S.comboSnap;
    const first = groupPieces(d);
    const gone = touched ? releaseCombo(d, g.id, { touched: true }) : null;
    S.groupCombo = null;
    S.comboSnap = null;
    paint();
    if (first && d.lines.includes(first)) focusKey(`edit-${first.id}`);
    else $('ticket-title').focus();
    if (gone) announce(`Kombi ${gone} aufgelöst, Preise nach Karte.`);
  }

  function closeTotal() {
    S.sheet = null;
    S.priceDraft = null;
    paint();
    focusKey('total-open');
  }

  // „Zurück zum Ausfüllen“: Blatt zu, unter den leeren Feldern steht jetzt „… leer“, Fokus ins erste.
  function backToFill(d) {
    S.sheet = null;
    d.warned = true;
    paint();
    const first = empties(d)[0];
    if (first === 'phone') $('t-phone').focus();
    else if (first === 'remember') focusKey('rem-ja');
    else if (first) $(`f-${first}`).focus();
    else focusKey('create');
  }

  function closeCurrentSheet() {
    if (S.sheet === 'reprint') {
      announce('Erst wählen: Drucken oder Fahrer anders informiert.');
      if (!sheetInHistory) {
        history.pushState({ fluvoSheet: true }, '');
        sheetInHistory = true;
      }
      return;
    }
    if (S.sheet === 'empty') backToFill(D());
    else if (S.sheet === 'line') closeLine();
    else if (S.sheet === 'total') closeTotal();
    else closeSheet(S.sheet === 'confirm' ? 'cancel' : 'kiview');
  }
  // Zurück-Geste des Geräts: schließt zuerst ein offenes Blatt (UX-Analyse 2026-10-18).
  let sheetInHistory = false;
  let skipPop = false;
  const syncSheetHistory = () => {
    if (S.sheet && !sheetInHistory) {
      history.pushState({ fluvoSheet: true }, '');
      sheetInHistory = true;
    } else if (!S.sheet && sheetInHistory) {
      sheetInHistory = false;
      skipPop = true;
      history.back();
    }
  };
  addEventListener('popstate', () => {
    if (skipPop) {
      skipPop = false;
      return;
    }
    if (sheetInHistory) {
      sheetInHistory = false;
      closeCurrentSheet();
    }
  });

  // Ändern speichern (amendOrder, im Prototyp nachgespielt). Warnung unter Mindestwert speichert trotzdem.
  function saveAmend(d) {
    const why = amendBlock(d);
    if (why) {
      announce(why);
      // Die fehlende Zone steht im Schritt „Adresse“: dorthin, sonst hülfe der Tipp nicht weiter.
      if (why === ZONE_TO_CHOOSE && d.step === 'items') {
        d.step = 'customer';
        paint();
        focusKey('f-place');
      }
      const rejected = why === comboBlock(d) ? comboStates(d).rejected : null;
      if (rejected) {
        const release = root.querySelector(`[data-focus-key="combo-release-${rejected.id}"]`);
        release?.scrollIntoView({ block: 'center' });
        release?.focus({ preventScroll: true });
      }
      return;
    }
    if (preset === 'aendernabgelehnt') {
      d.amend.status = 'rejected';
      paint();
      focusKey('rejected-back');
      return;
    }
    const t = terms(d);
    d.amend.newTotal = totals(d).subtotal + feeOf(d);
    d.amend.warning = Boolean(belowMin(d));
    d.status = 'created';
    if (!params.get('state')) storeAmended(d, t);
    // Pflicht-Hinweis, wenn der gedruckte Liefer-Bon nicht mehr stimmt: neuer Betrag (FA-11 Runde 64)
    // oder neue Adresse (Sirat 2026-10-19: der Fahrer hätte sonst die alte Adresse).
    const mustAsk =
      d.amend.origType === 'delivery' &&
      d.type === 'delivery' &&
      d.amend.printed &&
      (d.amend.newTotal !== d.amend.origTotal || addressChanged(d));
    if (mustAsk) {
      S.sheet = 'reprint';
      paint();
      focusKey('reprint-print');
      return;
    }
    paint();
    $('done-title').focus();
    announce(`Bestellung ${d.amend.no} geändert.`);
  }
  // Prototyp: die Übersicht zeigt die neue Fassung (sessionStorage), wie später nach dem Server-Ereignis.
  function storeAmended(d, t) {
    const items = d.lines.map((l) => {
      const it = itemById(l.itemId);
      return {
        quantity: l.qty,
        item_number: it.no,
        name: it.name,
        variant: l.variant || null,
        unit_price_cents: variantCents(l.itemId, l.variant) - creditCents(l),
        options: l.options.map((o) => {
          const op = it.options.find((x) => x.id === o);
          return [op.name, op.price[l.variant] ?? 0];
        }),
        note: l.note || undefined,
      };
    });
    const place = M.placeById(d.cust.place);
    const entry = {
      order_type: d.type,
      zone_id: t.state === 'zone' ? t.zone.id : null,
      items,
      ...(needsAddress(d) || addressChanged(d)
        ? {
            customer: {
              street: d.cust.street,
              house_number: d.cust.house,
              postal_code: place?.postal_code ?? '',
              floor: d.cust.floor || null,
            },
          }
        : {}),
    };
    try {
      const all = JSON.parse(sessionStorage.getItem('fluvo-amended') ?? '{}') ?? {};
      all[d.amend.no] = entry;
      sessionStorage.setItem('fluvo-amended', JSON.stringify(all));
    } catch {
      /* privater Modus: Übersicht zeigt dann die alte Fassung */
    }
  }

  // Schließt die aktive Eingabe; war es die letzte, geht es zurück zur Übersicht.
  function closeDraft(msg) {
    S.drafts = S.drafts.filter((x) => x.id !== S.active);
    if (!S.drafts.length) {
      location.href = OVERVIEW;
      return;
    }
    switchDraft(S.drafts[S.drafts.length - 1].id);
    if (msg) toast(msg);
  }
  function discard() {
    closeDraft('Eingabe verworfen.');
  }

  // Gemerkten Kunden übernehmen: Rufnummer, Name, bei Lieferung auch die Adresse. Die Lieferzeit wird
  // neu aus der Zone vorausgewählt; „Adresse merken?“ steht auf Ja, weil der Eintrag schon besteht
  // (Annahme, umstellbar).
  function pickCustomer(d, i) {
    const c = M.customerSuggestions(d.cust.phone)[i];
    if (!c) return;
    Object.assign(d.cust, {
      phone: window.fluvoPhone(c.phone),
      name: c.name,
      street: c.street,
      house: c.house,
      place: c.place,
      floor: c.floor,
      minutes: null,
      remember: 'ja',
    });
    d.known = c.id;
    d.psug = { open: false, active: -1 };
    $('t-phone').value = d.cust.phone;
    lastCustKey = null; // Formular mit den übernommenen Werten neu zeichnen
    paint();
    announce(
      `${c.name} übernommen${d.type === 'delivery' ? `: ${c.street} ${c.house}, ${M.placeById(c.place)?.name ?? ''}` : ''}.`,
    );
  }

  // Vorschlag übernehmen: Straße und ihr Ort aus der Liste, weiter mit der Hausnummer.
  function pickStreet(d, i) {
    const s = M.streetSuggestions(d.cust.street)[i];
    if (!s) return;
    const place = M.placeOfStreet(s);
    Object.assign(d.cust, {
      street: s.street,
      place: place ? place.id : d.cust.place,
      minutes: null,
    });
    d.sug = { open: false, active: -1 };
    $('f-street').value = s.street;
    $('f-place').value = d.cust.place;
    paint();
    $('f-house').focus();
    announce(`${s.street}${s.district ? `, ${s.district}` : ''} übernommen.`);
  }

  // Eingaben in Schritt 2: Zustand mitschreiben, Teile neu zeichnen (Felder selbst bleiben stehen).
  root.addEventListener('input', (e) => {
    if (e.target.dataset?.pre) {
      pre(D())[e.target.dataset.pre] = e.target.value;
      paint();
      return;
    }
    // Suche in den Extras: nur die Liste zeichnet neu, das Feld behält Cursor und Tastatur.
    if (e.target.id === 'pos-extra-q') {
      S.extraQ = e.target.value;
      paintExtras();
      return;
    }
    // Preis von Hand: Text nur merken (das Blatt baut sich dabei nicht neu), Grund zeichnet neu.
    if (e.target.id === 'total-input' || e.target.id === 'total-other') {
      S.priceDraft[e.target.id === 'total-input' ? 'text' : 'other'] = e.target.value;
      return;
    }
    if (e.target.id === 'total-reason') {
      S.priceDraft.reason = e.target.value;
      S.priceDraft.error = null;
      paint();
      return;
    }
    if (e.target.id === 'pos-without-add') {
      const id = e.target.value;
      if (!id) return;
      const it = itemById(S.group);
      // Reihenfolge wie die Zutatenliste.
      const order = it.base.map((b) => b.id);
      for (const p of targets())
        if (!p.without.includes(id))
          p.without = [...p.without, id].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      announce(`ohne ${it.base.find((b) => b.id === id).name}`);
      paint();
      return;
    }
    if (e.target.id === 'pos-note') {
      const typed = e.target;
      for (const p of targets()) p.note = typed.value;
      paint();
      // Kommt „mit Notiz“ in die Stückliste, baut sich das Blatt einmal neu: dort weiterschreiben.
      const note = $('pos-note');
      if (note !== typed) {
        note.focus();
        note.setSelectionRange(note.value.length, note.value.length);
      }
      return;
    }
    const key = e.target.dataset?.field;
    if (!key) return;
    const d = D();
    const zoneBefore = terms(d).zone?.id;
    d.cust[key] = e.target.value;
    if (key === 'street') d.sug = { open: true, active: -1 };
    if (key === 'phone') {
      d.psug = { open: true, active: -1 };
      d.known = null; // andere Nummer: nicht mehr der übernommene Kunde
    }
    // Andere Zone: wieder deren Zeit vorauswählen (FA-05, nichts bleibt „hängen“).
    if (terms(d).zone?.id !== zoneBefore) d.cust.minutes = null;
    paint();
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id !== 't-phone') return;
    const d = D();
    const len = M.customerSuggestions(d.cust.phone).length;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && len) {
      e.preventDefault();
      d.psug.open = true;
      d.psug.active =
        e.key === 'ArrowDown'
          ? Math.min(len - 1, d.psug.active + 1)
          : Math.max(0, d.psug.active - 1);
      paint();
    } else if (e.key === 'Enter' && d.psug.open && d.psug.active >= 0) {
      e.preventDefault();
      pickCustomer(d, d.psug.active);
    } else if (e.key === 'Escape' && d.psug.open && len) {
      e.preventDefault();
      e.stopPropagation();
      d.psug = { open: false, active: -1 };
      paint();
    }
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id !== 'f-street') return;
    const d = D();
    const n = d.sug.open ? M.streetSuggestions(d.cust.street).length : 0;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      d.sug.open = true;
      const len = M.streetSuggestions(d.cust.street).length;
      if (!len) return;
      d.sug.active =
        e.key === 'ArrowDown' ? Math.min(len - 1, d.sug.active + 1) : Math.max(0, d.sug.active - 1);
      paint();
    } else if (e.key === 'Enter' && n && d.sug.active >= 0) {
      e.preventDefault();
      pickStreet(d, d.sug.active);
    } else if (e.key === 'Escape' && n) {
      e.preventDefault();
      e.stopPropagation();
      d.sug = { open: false, active: -1 };
      paint();
    }
  });
  // Tippen bleibt Tippen (Sirat 2026-10-18): Solange ein Feld den Fokus hat, nehmen Knöpfe, Artikel und
  // Zettelzeilen ihn nicht weg, die Tastatur bleibt offen und erst alle Artikel werden aufgenommen. Zu
  // geht sie über „Weiter“ (der Knopf setzt den Fokus selbst weg) oder einen Tipp auf eine freie Fläche.
  // Das gilt auch für die Straßenvorschläge, sonst schlösse die Liste vor dem Klick.
  root.addEventListener('mousedown', (e) => {
    if (!isField(document.activeElement)) return;
    const hit = e.target.closest('button, [data-act], .item, .cart__line');
    if (hit && !isField(hit)) e.preventDefault();
  });
  root.addEventListener('focusout', (e) => {
    if (e.target.id !== 't-phone' || !D().psug.open) return;
    D().psug = { open: false, active: -1 };
    paint();
  });
  root.addEventListener('focusout', (e) => {
    if (e.target.id !== 'f-street' || !D().sug.open) return;
    D().sug = { open: false, active: -1 };
    paint();
  });

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.sheet) {
      closeCurrentSheet();
      return;
    }
    // Schritt-Reiter: Pfeiltasten wechseln den Schritt.
    const tab = e.target.closest('[role="tab"]');
    if (!tab || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    D().step =
      e.key === 'Home'
        ? 'items'
        : e.key === 'End'
          ? 'customer'
          : D().step === 'items'
            ? 'customer'
            : 'items';
    paint();
    focusKey(`tab-${D().step}`);
  });

  const phoneMq = matchMedia('(max-width: 760px)');
  const placePhone = () => {
    const field = $('r-phone');
    if (phoneMq.matches) $('r-top').after(field);
    else $('r-ticket-rest').before(field);
  };
  phoneMq.addEventListener('change', placePhone);
  placePhone();

  // Tastatur offen: ein Eingabefeld hat den Fokus und es bleibt wenig Höhe (die Bildschirmtastatur
  // verkleinert die App). Dann zeigt die Seite nur, was beim Tippen zählt (Klasse kb-open). Im Produkt
  // zusätzlich über visualViewport, weil iOS die Tastatur darüberlegt statt die Höhe zu verkleinern.
  const KB_MAX_HEIGHT = 600;
  const syncKeyboard = () => {
    document.documentElement.classList.toggle(
      'kb-open',
      isField(document.activeElement) && innerHeight < KB_MAX_HEIGHT,
    );
  };
  // Die Tastatur geht erst nach dem Fokus auf; deshalb auch kurz danach und bei jeder Größenänderung prüfen.
  addEventListener('resize', syncKeyboard);
  window.visualViewport?.addEventListener('resize', syncKeyboard);
  document.addEventListener('focusin', () => {
    syncKeyboard();
    setTimeout(syncKeyboard, 120);
  });
  document.addEventListener('focusout', () => setTimeout(syncKeyboard, 0));

  // ---------- Vorführ-Zustände Kombi: „zwei Pizzen, Salat und ein Getränk“ am Telefon, erfundene Daten (Cola ist im Prototyp aus) ----------
  // Erst hier, weil die Kombi-Rechnung Zeit-Abschnitt und Zettel braucht, die weiter oben definiert sind.
  const fillCombo = (d) => {
    addLine(d, 'i23', 'groß', { options: ['champignons', 'zwiebeln'] });
    addLine(d, 'i23a', 'groß', { options: ['kaese'] });
    addLine(d, 'i53', '');
    addLine(d, 'i15', '');
  };
  if (['kombi', 'kombigewaehlt', 'kombiart', 'kombitag', 'kombipasst', 'kombiweg'].includes(preset)) {
    fillCombo(first);
    if (preset !== 'kombi') pickCombo(first, suggestions(first)[0]);
    if (preset === 'kombiart') first.type = 'takeaway';
    // Salami klein statt groß: passt nicht mehr zu „2 Pizzen groß“.
    if (preset === 'kombipasst') first.lines.find((l) => l.itemId === 'i23a').variant = 'klein';
    if (preset === 'kombiweg') first.goneOffers = ['c-fam'];
    // Vorbestellung für Do 22.10.: Die Kombi gilt nur Fr, Sa und So.
    if (preset === 'kombitag') {
      first.step = 'customer';
      Object.assign(first.cust, {
        phone: '23125 017',
        name: 'Testkunde A',
        street: 'Musterstraße',
        house: '12',
        place: 'z1',
        floor: '2. OG',
        remember: 'ja',
        when: 'preorder',
        pre: { date: '2026-10-22', time: '19:00' },
      });
    }
  }
  if (preset === 'kombiteilen' || preset === 'kombigeteilt') {
    addLine(first, 'i23', 'groß', { qty: 4 });
    addLine(first, 'i53', '');
    addLine(first, 'i15', '');
    if (preset === 'kombigeteilt') pickCombo(first, suggestions(first)[0]);
  }
  if (preset === 'kombimehr') {
    addLine(first, 'i23', 'groß', { qty: 4 });
    addLine(first, 'i53', '', { qty: 2 });
    addLine(first, 'i15', '', { qty: 2 });
    addLine(first, 'i24', 'klein'); // Tagespreis Pizzatag: die Ersparnis der Kombi rechnet gegen 7,00 €
    addLine(first, 'i14', '');
  }
  // Ändern: 0415 mit Kombi Familienabend und Pizza Tonno zum Tagespreis, wie im Detail der Übersicht.
  if (preset === 'kombiaendern' || preset === 'kombiaufgeloest') {
    const d = D();
    const gid = `g${++comboSeq}`;
    d.lines = [];
    fillCombo(d);
    for (const l of d.lines) l.combo = gid;
    d.lines.find((l) => l.itemId === 'i23a').note = 'gut durchgebacken';
    addLine(d, 'i24', 'klein');
    d.combos = [{ id: gid, offerId: 'c-fam', carried: true }];
    d.amend.origTotal = totals(d).subtotal + feeOf(d);
    d.amend.base = amendSig(d);
    // Salami bekommt Peperoni dazu: die Position ist berührt, die Kombi löst sich auf und passt noch.
    if (preset === 'kombiaufgeloest') {
      d.lines.find((l) => l.itemId === 'i23a').options = ['kaese', 'peperoni'];
      releaseCombo(d, gid, { touched: true });
    }
  }

  if (openAtStart) {
    S.sheet = 'line';
    openPieces(first, openAtStart);
  }
  if (preset === 'abgelehnt') createOrder(first, { reject: 'i14' });
  if (['angelegt', 'abholungangelegt', 'mitnehmenangelegt'].includes(preset) || preState?.created)
    createOrder(first);
  if (['aenderndruck', 'aendernbon'].includes(preset)) {
    saveAmend(D());
  } else paint();
  if (preset === 'start' || preset === 'suche') input.focus();
  if (S.sheet === 'empty') focusKey('create-anyway');
  if (S.sheet === 'line') focusKey(`piece-${S.lineId}`);
  if (preset === 'bekannt') {
    $('t-phone').focus();
    D().psug.open = true;
    paint();
  }
  if (preset === 'vorschlag') {
    $('f-street').focus();
    D().sug.open = true;
    paint();
  }
})();
