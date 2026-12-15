// Prototyp K10 · Inhaber · Kundendaten (ADR 0066, ADR 0038). Auskunft und Löschung je Rufnummer oder
// Bestellnummer, dazu die beiden Löschfristen. Nur der Inhaber. Der Suchbegriff lebt nur im Zustand dieser
// Ansicht: nicht in der Adresse, nicht in history.state, nicht im Speicher, nicht in der Konsole. Im Produkt
// geht er als POST-Body an den Server (Inhaber-only, eigene strenge Drossel); die Antwort trägt die Daten,
// weil es eine Auskunft an den Verantwortlichen ist. Belege (Klasse b) bleiben bei jeder Löschung stehen.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const { esc } = window.h;

  window.fluvoStates = [
    ['leer', 'Leer'],
    ['treffer', 'Treffer'],
    ['ohneeintrag', 'Treffer ohne Kundeneintrag'],
    ['rueckruf', 'Treffer mit Rückruf'],
    ['bestellnummer', 'Treffer per Bestellnummer'],
    ['keine', 'Keine Treffer'],
    ['laden', 'Laden'],
    ['fehler', 'Fehler'],
    ['gedrosselt', 'Gedrosselt'],
    ['loeschen', 'Alles löschen?'],
    ['eintrag', 'Nur Eintrag löschen?'],
    ['geloescht', 'Gelöscht'],
    ['frist', 'Löschfrist ändern'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'leer';

  // Erfunden und erkennbar unecht: Rufnummern aus 030 23125 xxx, Orte aus den Testzonen des Prototyps.
  const CUSTOMERS = [
    {
      id: 'c1',
      phone: '+49 30 23125 017',
      name: 'Testkunde A',
      street: 'Musterstraße',
      house: '12',
      postal: '99901',
      place: 'Beispielstadt/Mitte',
      floor: '2. OG',
      since: '2026-03-14',
      lastOrder: '2026-10-16',
          },
  ];
  const ORDERS = [
    { no: '0415', at: '2026-10-16', time: '19:02', type: 'Lieferung', name: 'Testkunde A', phone: '+49 30 23125 017', address: 'Musterstraße 12, 2. OG, 99901 Beispielstadt/Mitte', note: 'Klingel geht nicht, bitte anrufen', itemNotes: ['gut durchgebacken'] },
    { no: '0367', at: '2026-10-02', time: '18:15', type: 'Lieferung', name: 'Testkunde A', phone: '+49 30 23125 017', address: 'Musterstraße 12, 2. OG, 99901 Beispielstadt/Mitte', note: null, itemNotes: [] },
    { no: '0233', at: '2026-09-11', time: '12:40', type: 'Abholung', name: 'Testkunde A', phone: '+49 30 23125 017', address: null, note: null, itemNotes: [] },
    { no: '0019', at: '2026-03-14', time: '20:05', type: 'Lieferung', name: 'Testkunde A', phone: '+49 30 23125 017', address: 'Beispielweg 3, 99903 Probehausen', note: 'Hinterhaus', itemNotes: ['ohne Knoblauch'] },
    // „Adresse merken?“ mit Nein: Kundendaten nur an der Bestellung, kein Kundeneintrag.
    { no: '0388', at: '2026-10-09', time: '19:30', type: 'Lieferung', name: 'Testkundin H', phone: '+49 30 23125 042', address: 'Probeallee 9, 99903 Probehausen', note: null, itemNotes: [] },
    // Ohne Rufnummer: nur über die Bestellnummer zu finden (zweiter Einstieg, ADR 0066 F3).
    { no: '0405', at: '2026-10-14', time: '18:48', type: 'Lieferung', name: 'Testkunde J', phone: null, address: 'Am Markt 2, 99901 Beispielstadt', note: 'Bitte nicht klingeln', itemNotes: [] },
  ];

  // Rückrufe der Telefon-KI (ADR 0074); 23125 061 steht nur auf einem Rückruf.
  const CALLBACKS = [
    { at: '2026-10-16', time: '18:40', done: null, reason: 'Große Bestellung', name: 'Testanrufer K', phone: '+49 30 23125 061', address: 'Probeweg 3, 99902 Musterdorf', items: 2 },
    { at: '2026-10-14', time: '18:40', done: '19:05', reason: 'Beschwerde', name: null, phone: '+49 30 23125 061', address: null, items: 0 },
  ];

  // Rufnummer auf eine Form bringen, wie der Ziffern-Schlüssel im Produkt (ADR 0066 F2): „030 23125 017“,
  // „+49 30 23125 017“ und „23125 017“ (ohne Vorwahl, Ortsnetz des Restaurants) finden dasselbe.
  const AREA = '4930';
  const phoneKey = (raw) => {
    const t = String(raw ?? '').trim();
    const x = t.replace(/\D/g, '');
    if (t.startsWith('+')) return x;
    if (x.startsWith('00')) return x.slice(2);
    if (x.startsWith('0')) return `49${x.slice(1)}`;
    return `${AREA}${x}`;
  };
  const orderKey = (n) => String(n ?? '').replace(/\D/g, '').replace(/^0+/, '');

  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const day = (iso, withWeekday = true) => {
    const d = new Date(`${iso}T12:00:00Z`);
    const dmy = `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
    return withWeekday ? `${WD[d.getUTCDay()]} ${dmy}` : dmy;
  };
  const plusMonths = (iso, m) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + m);
    return d.toISOString().slice(0, 10);
  };

  // Einstellbar sind nur die Monate (Sirat, 2026-11-19). Ab wann gezählt wird, steht fest im Code: beim
  // Kundeneintrag ab der letzten Bestellung, bei den Kundendaten einer Bestellung ab ihrem Tag.
  const MAX_MONTHS = 24; // vorläufige Höchstdauer laut Anwalt (Q10)

  const SEARCH_LIMIT = 5; // Suchen je Minute, danach gedrosselt (im Produkt Server-Drossel, ADR 0036)
  const THROTTLE_MS = 60000;
  const LOAD_MS = 600;

  const ui = {
    sheet: null,
    online: s !== 'offline',
    mode: 'phone',
    term: '',
    error: null,
    status: 'idle', // idle | loading | done | failed | throttled | erased
    query: null, // { mode, term } der letzten Suche
    erased: null,
    retention: { customerMonths: 24, orderMonths: 24 },
    searches: [],
    throttledUntil: 0,
  };

  const preset = (mode, term, status = 'done') => {
    ui.mode = mode;
    ui.term = term;
    ui.query = { mode, term };
    ui.status = status;
  };
  if (['treffer', 'loeschen', 'eintrag'].includes(s)) preset('phone', '23125 017');
  if (s === 'ohneeintrag') preset('phone', '23125 042');
  if (s === 'rueckruf') preset('phone', '030 23125 061');
  if (s === 'bestellnummer') preset('order', '0405');
  if (s === 'keine') preset('phone', '23125 099');
  if (s === 'laden') preset('phone', '23125 017', 'loading');
  if (s === 'fehler') preset('phone', '23125 017', 'failed');
  if (s === 'gedrosselt') {
    preset('phone', '23125 017', 'throttled');
    ui.throttledUntil = Infinity;
  }
  if (s === 'loeschen') ui.sheet = { kind: 'eraseAll', back: 'erase-all' };
  if (s === 'eintrag') ui.sheet = { kind: 'eraseEntry', back: 'erase-entry' };
  if (s === 'geloescht') {
    ui.status = 'erased';
    ui.erased = { mode: 'phone', customer: true, orders: 4 };
  }
  if (s === 'frist') ui.sheet = { kind: 'retention', which: 'customer', back: 'frist-customer', months: '24', error: null };

  const throttled = () => Date.now() < ui.throttledUntil;
  const searchWhy = () =>
    !ui.online
      ? 'Keine Verbindung: Suchen geht erst wieder mit Verbindung.'
      : throttled()
        ? 'Zu viele Suchen. In einer Minute geht es wieder.'
        : ui.status === 'loading'
          ? 'Die Suche läuft noch.'
          : null;
  const why = () => (ui.online ? null : O.OFFLINE_WHY);

  // Treffer zur letzten Suche; gelöschte Zeilen sind weg, der Beleg bliebe im Produkt stehen.
  const result = () => {
    const q = ui.query;
    if (!q) return null;
    if (q.mode === 'phone') {
      const k = phoneKey(q.term);
      const customer = CUSTOMERS.find((c) => !c.erased && phoneKey(c.phone) === k) ?? null;
      const orders = ORDERS.filter((o) => !o.erased && o.phone && phoneKey(o.phone) === k);
      const stored = customer?.phone ?? orders[0]?.phone;
      return { mode: 'phone', label: stored ? window.fluvoPhone(stored) : q.term, customer, orders, callbacks: CALLBACKS.filter((c) => !c.erased && phoneKey(c.phone) === k) };
    }
    const o = ORDERS.find((x) => !x.erased && orderKey(x.no) === orderKey(q.term));
    return { mode: 'order', label: `Bestellung ${o?.no ?? q.term}`, customer: null, orders: o ? [o] : [], callbacks: [] };
  };
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const foundParts = (r) => [
    r.customer ? '1 Kundeneintrag' : 'Kein Kundeneintrag',
    count(r.orders.length, 'Bestellung', 'Bestellungen'),
    ...(r.callbacks.length ? [count(r.callbacks.length, 'Rückruf', 'Rückrufe')] : []),
  ];
  const summary = (r) =>
    r.mode === 'order'
      ? r.orders.length
        ? '1 Bestellung mit Kundendaten gefunden.'
        : 'Keine Kundendaten zu dieser Bestellnummer.'
      : r.customer || r.orders.length || r.callbacks.length
        ? `${foundParts(r).join(', ')} mit Kundendaten gefunden.`
        : 'Nichts gespeichert zu dieser Rufnummer.';

  // ---------- Suchen ----------
  const searchPanel = () => {
    const phone = ui.mode === 'phone';
    return `
    <section class="panel" aria-labelledby="h-search">
      <div class="panel__head"><h2 id="h-search">Suchen</h2></div>
      <p class="panel__hint">Wenn ein Kunde fragt, was gespeichert ist, oder um Löschung bittet. Gesucht wird in allen Bestellungen, nicht nur heute.</p>
      <div class="chips" role="group" aria-label="Suchen nach">
        ${O.pick({ label: 'Rufnummer', act: 'mode', data: { key: 'phone' }, key: 'mode-phone', on: phone })}
        ${O.pick({ label: 'Bestellnummer', act: 'mode', data: { key: 'order' }, key: 'mode-order', on: !phone })}
      </div>
      <div class="search">
        ${O.field({
          id: 'q-term',
          bind: 'term',
          label: phone ? 'Rufnummer' : 'Bestellnummer',
          value: ui.term,
          type: phone ? 'tel' : 'text',
          inputmode: phone ? 'tel' : 'numeric',
          maxlength: phone ? 30 : 6,
          hint: phone ? 'Die ganze Nummer, mit oder ohne Vorwahl.' : 'Steht auf dem Bon, zum Beispiel 0405. Für Bestellungen ohne Rufnummer.',
          error: ui.error,
        })}
        ${O.btn({ label: ui.status === 'loading' ? 'Sucht …' : 'Suchen', act: 'search', key: 'q-go', kind: 'primary', icon: 'search', why: searchWhy() })}
      </div>
      <p class="panel__hint">Die Suche steht nicht in der Adresszeile und wird nirgends gespeichert.</p>
    </section>`;
  };

  const notes = () => {
    const n = [];
    if (!ui.online) n.push(O.offlineNote());
    if (ui.status === 'throttled')
      n.push(
        `<div class="note note--warning" role="status">${I('clock')}<div><b>Zu viele Suchen, kurz warten</b><span>In einer Minute geht es wieder. So lässt sich der Kundenbestand nicht Nummer für Nummer abfragen.</span></div></div>`,
      );
    if (ui.status === 'failed')
      n.push(
        `<div class="note note--error" role="alert">${I('alert')}<div><b>Suche hat nicht geklappt</b><span>Es wurde nichts angezeigt und nichts gelöscht. Bitte noch einmal suchen.</span></div><div class="note__acts">${O.btn({ label: 'Erneut suchen', act: 'search', key: 'retry', why: searchWhy() })}</div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  // ---------- Auskunft ----------
  const fact = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '');
  const ownAuto = (iso, months) => `Wird von selbst gelöscht: ${day(plusMonths(iso, months), false)}`;

  const customerRecord = (r) => {
    const c = r.customer;
    if (!c)
      return `<div class="record"><h3>Kundeneintrag</h3><p class="record__meta">Kein Kundeneintrag gespeichert. „Adresse merken?“ wurde nicht mit Ja beantwortet, oder der Eintrag ist gelöscht.</p></div>`;
    const ret = ui.retention;
    return `<div class="record">
      <h3>Kundeneintrag</h3>
      <dl class="facts">
        ${fact('Name', c.name)}
        ${fact('Rufnummer', window.fluvoPhone(c.phone))}
        ${fact('Adresse', `${c.street} ${c.house}${c.floor ? `, ${c.floor}` : ''}, ${c.postal} ${c.place}`)}
        ${fact('Gemerkt seit', `${day(c.since)} · „Adresse merken?“ mit Ja`)}
        ${fact('Letzte Bestellung', day(c.lastOrder))}
      </dl>
      <p class="record__meta">${ownAuto(c.lastOrder, ret.customerMonths)} (${ret.customerMonths} Monate nach der letzten Bestellung)</p>
    </div>`;
  };

  const orderRecord = (o) => `<li class="record">
      <h4>Bestellung ${esc(o.no)} <span class="record__meta">· ${day(o.at)}, ${o.time} · ${esc(o.type)}</span></h4>
      <dl class="facts">
        ${fact('Name', o.name)}
        ${fact('Rufnummer', o.phone ? window.fluvoPhone(o.phone) : '')}
        ${fact('Adresse', o.address)}
        ${fact('Notiz', o.note)}
        ${fact('Notizen zu Positionen', o.itemNotes.join(' · '))}
      </dl>
      <p class="record__meta">${ownAuto(o.at, ui.retention.orderMonths)}</p>
    </li>`;

  const DISHES_MISSING =
    'Welche Gerichte gewünscht waren, steht nicht in dieser Auskunft. Es ist am Rückruf gespeichert und wird mit ihm gelöscht.';
  const CALLBACKS_KEPT = '7 Tage nach „Erledigt“, spätestens 30 Tage nach dem Anruf';
  const keptText = (r) => {
    const where = [r.orders.length ? 'Bestellungen' : '', r.callbacks.length ? 'Rückrufen' : ''].filter(Boolean);
    return where.length ? `In ${where.join(' und ')} bleiben die Kundendaten bis zu ihrer Frist.` : '';
  };
  const eraseAllText = (r) => {
    const text = [
      r.customer ? 'der Kundeneintrag' : '',
      r.orders.length ? `die Kundendaten in ${count(r.orders.length, 'Bestellung', 'Bestellungen')}` : '',
      r.callbacks.length ? `alle Angaben in ${count(r.callbacks.length, 'Rückruf', 'Rückrufen')}` : '',
    ].filter(Boolean).join(', ').replace(/, (?=[^,]*$)/, ' und ');
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  };
  const callbackRecord = (c) => `<li class="record">
      <h4>Rückruf vom ${day(c.at)}, ${c.time} <span class="record__meta">· ${c.done ? `erledigt ${day(c.at)}, ${c.done}` : 'noch offen'}</span></h4>
      <dl class="facts">
        ${fact('Grund', c.reason)}
        ${fact('Name', c.name)}
        ${fact('Rufnummer', window.fluvoPhone(c.phone))}
        ${fact('Adresse', c.address)}
        ${fact('Gewünscht', c.items ? count(c.items, 'Position', 'Positionen') : '')}
      </dl>
    </li>`;

  // Sicherungen laufen nur ab (ADR 0062); nach einem Rückspielen holt das Löschregister die Löschung nach (ADR 0066).
  // Ohne Zahl: Die Aufbewahrung ist eine Einstellung des Servers.
  const BACKUPS = 'Kopien in älteren Sicherungen, bis diese ablaufen. Wird eine zurückgespielt, wird erneut gelöscht.';
  const BELEG = `<div class="note note--info">${I('info')}<div><b>Belege bleiben 10 Jahre</b><span>Datum, Gerichte und Beträge jeder Bestellung sind Buchungsbelege und müssen aufbewahrt werden. Sie sind nicht Teil der Löschung und tragen danach keinen Namen, keine Rufnummer und keine Adresse mehr.</span></div></div>`;

  const resultPanel = () => {
    if (ui.status === 'loading')
      return `<section class="panel" aria-labelledby="h-result" aria-busy="true">
        <h2 id="h-result" class="result__title" tabindex="-1" data-focus-key="h-result">Sucht in allen Bestellungen …</h2>
        <p class="panel__hint">Das dauert einen Moment.</p>
      </section>`;
    if (ui.status === 'erased') {
      const e = ui.erased;
      const n = e.orders;
      const cb = e.callbacks ?? 0;
      return `<section class="panel" aria-labelledby="h-result">
        <h2 id="h-result" class="result__title" tabindex="-1" data-focus-key="h-result">${e.mode === 'order' ? 'Kundendaten der Bestellung gelöscht' : 'Kundendaten gelöscht'}</h2>
        <ul class="consequences">
          ${e.customer ? '<li>Der Kundeneintrag ist gelöscht. Bei Anrufen wird nichts mehr vorgeschlagen.</li>' : ''}
          ${n ? `<li>In ${count(n, 'Bestellung', 'Bestellungen')} sind Name, Rufnummer, Adresse und Notizen gelöscht.</li>` : ''}
          ${cb ? `<li>${count(cb, 'Rückruf ist', 'Rückrufe sind')} gelöscht.</li>` : ''}
          ${n ? '<li>Die Belege bleiben und zeigen „Kundendaten gelöscht“.</li>' : ''}
          <li>In älteren Sicherungen bleiben Kopien, bis diese ablaufen. Wird eine zurückgespielt, wird erneut gelöscht.</li>
          <li>flovu hält fest, dass gelöscht wurde, ohne Personendaten.</li>
        </ul>
        <div>${O.btn({ label: 'Neue Suche', act: 'newsearch', icon: 'search' })}</div>
      </section>`;
    }
    if (ui.status !== 'done') return '';
    const r = result();
    if (!r.customer && !r.orders.length && !r.callbacks.length)
      return `<section class="panel" aria-labelledby="h-result">
        <h2 id="h-result" class="result__title" tabindex="-1" data-focus-key="h-result">Nichts gespeichert</h2>
        <p>${r.mode === 'phone' ? 'Zu dieser Rufnummer gibt es keinen Kundeneintrag, keine Bestellung mit Kundendaten und keinen Rückruf.' : 'Zu dieser Bestellnummer sind keine Kundendaten gespeichert.'}</p>
        ${r.mode === 'phone' ? `<p class="panel__hint">Hat der Kunde ohne Rufnummer bestellt oder sie nur für einen Rückruf genannt, über die Bestellnummer suchen.</p><p class="panel__hint">Einen Rückruf ohne Rufnummer und ohne Bestellung findet die Suche nicht. Er wird spätestens 30 Tage nach dem Anruf gelöscht.</p><div>${O.btn({ label: 'Nach Bestellnummer suchen', act: 'mode', data: { key: 'order' }, key: 'to-order' })}</div>` : ''}
      </section>`;
    const o = r.orders[0];
    return `<section class="panel" aria-labelledby="h-result">
      <div class="panel__head">
        <h2 id="h-result" class="result__title" tabindex="-1" data-focus-key="h-result">Gespeichert zu ${esc(r.label)}</h2>
        ${O.btn({ label: 'Als Datei herunterladen', act: 'download', icon: 'download', srLabel: 'Auskunft als JSON-Datei' })}
      </div>
      <p class="panel__hint">${r.mode === 'phone' ? `${foundParts(r).join(' · ')} mit Kundendaten` : `${esc(o.type)} vom ${day(o.at)}`}</p>
      ${r.mode === 'phone' ? customerRecord(r) : ''}
      <h3 class="form__title">${r.mode === 'phone' ? 'Bestellungen mit Kundendaten' : 'Kundendaten der Bestellung'}</h3>
      ${r.orders.length ? `<ul class="records">${r.orders.map(orderRecord).join('')}</ul>` : '<p class="panel__hint">Keine Bestellung mit Kundendaten.</p>'}
      ${r.callbacks.length ? `<h3 class="form__title">Rückrufe</h3><ul class="records">${r.callbacks.map(callbackRecord).join('')}</ul>${r.callbacks.some((c) => c.items) ? `<p class="panel__hint">${DISHES_MISSING}</p>` : ''}` : ''}
      ${r.mode === 'order' && o.phone ? `<div>${O.btn({ label: 'Alles zu dieser Rufnummer zeigen', act: 'byphone', data: { no: o.no }, key: 'byphone' })}</div>` : ''}
      ${r.orders.length ? BELEG : ''}
    </section>
    ${erasePanel(r)}`;
  };

  // ---------- Löschen ----------
  // Zwei getrennte Wege: Widerruf „nicht mehr merken“ nimmt nur den Kundeneintrag weg; die Löschung auf
  // Anfrage nimmt alles zur Rufnummer. Per Bestellnummer gibt es nur den einen Weg (genau diese Bestellung).
  const erasePanel = (r) => {
    const rows = [];
    if (r.mode === 'phone' && r.customer)
      rows.push(`<li class="setrow">
        <div class="setrow__main"><b>Nur den Kundeneintrag löschen</b><span>Wenn der Kunde sagt: „Bitte nicht mehr merken“. Name und Adresse werden bei Anrufen nicht mehr vorgeschlagen. ${keptText(r)}</span></div>
        <div class="setrow__acts">${O.btn({ label: 'Eintrag löschen', act: 'eraseEntry', key: 'erase-entry', why: why(), popup: true })}</div>
      </li>`);
    rows.push(
      r.mode === 'phone'
        ? `<li class="setrow">
        <div class="setrow__main"><b>Alles zu dieser Rufnummer löschen</b><span>Wenn der Kunde um Löschung bittet. ${eraseAllText(r)}</span></div>
        <div class="setrow__acts">${O.btn({ label: 'Alles löschen', act: 'eraseAll', key: 'erase-all', why: why(), popup: true })}</div>
      </li>`
        : `<li class="setrow">
        <div class="setrow__main"><b>Kundendaten dieser Bestellung löschen</b><span>Name, Rufnummer, Adresse und Notizen nur dieser Bestellung. Ein Kundeneintrag bleibt; dafür nach Rufnummer suchen.</span></div>
        <div class="setrow__acts">${O.btn({ label: 'Löschen', act: 'eraseAll', key: 'erase-all', why: why(), popup: true, srLabel: `Kundendaten der Bestellung ${r.orders[0].no}` })}</div>
      </li>`,
    );
    return `<section class="panel erase" aria-labelledby="h-erase">
      <div class="panel__head"><h2 id="h-erase">Löschen</h2></div>
      <ul class="setrows">${rows.join('')}</ul>
    </section>`;
  };

  const confirmBox = (r) =>
    `<div class="confirm" id="erase-check"><span>${r.mode === 'phone' ? 'Rufnummer' : 'Bestellnummer'}</span><b>${esc(r.mode === 'phone' ? r.label : r.orders[0].no)}</b><span>${r.mode === 'phone' ? foundParts(r).join(' · ') : `${esc(r.orders[0].type)} vom ${day(r.orders[0].at)}`}</span></div>`;
  const NOT_UNDO = `<div class="note note--warning">${I('alert')}<div><b>Lässt sich nicht rückgängig machen.</b></div></div>`;

  const eraseAllSheet = () => {
    const r = result();
    const n = r.orders.length;
    const cb = r.callbacks;
    const open = cb.filter((c) => !c.done).length;
    const phone = r.mode === 'phone';
    return O.sheet({
      title: phone ? 'Alles zu dieser Rufnummer löschen?' : 'Kundendaten dieser Bestellung löschen?',
      line: false,
      describedBy: 'erase-check',
      body: `${confirmBox(r)}
        <div class="sheet__group">
          <h3>Wird gelöscht</h3>
          <ul class="consequences">
            ${phone && r.customer ? '<li>Der Kundeneintrag: Name, Rufnummer, Adresse. Bei Anrufen wird nichts mehr vorgeschlagen.</li>' : ''}
            ${n ? `<li>${phone ? `In ${count(n, 'Bestellung', 'Bestellungen')}` : 'In dieser Bestellung'}: Name, Rufnummer, Adresse und Notizen.</li>` : ''}
            ${cb.length ? `<li>${count(cb.length, 'Rückruf', 'Rückrufe')} mit allen Angaben.${open ? ` Noch offen: ${open}. Danach ${open === 1 ? 'steht er' : 'stehen sie'} nicht mehr unter „Zurückrufen“.` : ''}</li>` : ''}
          </ul>
        </div>
        <div class="sheet__group">
          <h3>Bleibt</h3>
          <ul class="consequences">
            ${n ? `<li>${phone ? 'Die Belege' : 'Der Beleg'}: Datum, Gerichte, Beträge. ${phone ? 'Sie bleiben' : 'Er bleibt'} 10 Jahre und ${phone ? 'zeigen' : 'zeigt'} „Kundendaten gelöscht“.</li>` : ''}
            <li>${BACKUPS}</li>
          </ul>
        </div>
        ${NOT_UNDO}`,
      actions: O.btn({ label: 'Endgültig löschen', act: 'eraseAllYes', kind: 'primary', big: true, why: why() }),
    });
  };

  const eraseEntrySheet = () => {
    const r = result();
    return O.sheet({
      title: 'Nur den Kundeneintrag löschen?',
      line: false,
      describedBy: 'erase-check',
      body: `${confirmBox(r)}
        <div class="sheet__group">
          <h3>Wird gelöscht</h3>
          <ul class="consequences">
            <li>Der Kundeneintrag: Name, Rufnummer, Adresse. Bei Anrufen wird nichts mehr vorgeschlagen, „Adresse merken?“ fragt wieder neu.</li>
            <li>flovu hält den Widerruf fest, ohne Personendaten.</li>
          </ul>
        </div>
        <div class="sheet__group">
          <h3>Bleibt</h3>
          <ul class="consequences">
            ${r.orders.length ? `<li>Die Kundendaten in ${count(r.orders.length, 'Bestellung', 'Bestellungen')}, bis ihre Löschfrist abläuft.${r.callbacks.length ? '' : ' Soll alles weg: „Alles löschen“.'}</li>` : ''}
            ${r.callbacks.length ? `<li>Die Angaben in ${count(r.callbacks.length, 'Rückruf', 'Rückrufen')}, bis ${CALLBACKS_KEPT}. Soll alles weg: „Alles löschen“.</li>` : ''}
            <li>Die Belege.</li>
            <li>${BACKUPS}</li>
          </ul>
        </div>
        ${NOT_UNDO}`,
      actions: O.btn({ label: 'Eintrag löschen', act: 'eraseEntryYes', kind: 'primary', big: true, why: why() }),
    });
  };

  // ---------- Löschfristen ----------
  const retentionPanel = () => {
    const r = ui.retention;
    return `<section class="panel" aria-labelledby="h-frist">
      <div class="panel__head"><h2 id="h-frist">Löschfristen ${O.gap('Einstellung je Restaurant und die tägliche Durchsicht fehlen (ADR 0066 Abschnitt 6).')}</h2></div>
      <div class="note note--info">${I('info')}<div><b>Vorläufig, Angabe des Anwalts</b><span>Gilt, bis seine endgültige Antwort da ist. Gelöscht wird einmal am Tag von selbst.</span></div></div>
      <ul class="setrows">
        <li class="setrow">
          <div class="setrow__main"><b>Kundeneintrag</b><span>${r.customerMonths} Monate nach der letzten Bestellung</span></div>
          <div class="setrow__acts">${O.btn({ label: 'Ändern', act: 'frist', data: { which: 'customer' }, key: 'frist-customer', why: why(), popup: true, srLabel: 'Frist Kundeneintrag' })}</div>
        </li>
        <li class="setrow">
          <div class="setrow__main"><b>Kundendaten in Bestellungen</b><span>${r.orderMonths} Monate nach der Bestellung</span></div>
          <div class="setrow__acts">${O.btn({ label: 'Ändern', act: 'frist', data: { which: 'order' }, key: 'frist-order', why: why(), popup: true, srLabel: 'Frist Kundendaten in Bestellungen' })}</div>
        </li>
      </ul>
      <p class="panel__hint">Rückrufe der Telefon-KI löscht flovu ${CALLBACKS_KEPT}.</p>
      <p class="panel__hint">Belege sind davon nicht betroffen, sie bleiben 10 Jahre.</p>
    </section>`;
  };

  const retentionSheet = () => {
    const f = ui.sheet;
    const customer = f.which === 'customer';
    return O.sheet({
      title: customer ? 'Frist für den Kundeneintrag' : 'Frist für Kundendaten in Bestellungen',
      sub: 'Vorläufig, Angabe des Anwalts.',
      body: `
        ${O.field({ id: 'f-months', bind: 'months', label: 'Monate', value: f.months, inputmode: 'numeric', maxlength: 2, hint: `1 bis ${MAX_MONTHS}. Länger geht nicht: Das ist die vorläufige Höchstdauer laut Anwalt.`, error: f.error })}
        <p class="panel__hint">${customer ? 'Gezählt ab der letzten Bestellung.' : 'Gezählt ab dem Tag der Bestellung.'}</p>
        <p class="panel__hint">Wird die Frist kürzer, löscht der nächste Lauf alles, was dann älter ist${customer ? '' : ', außer bei noch offenen Bestellungen'}.</p>`,
      actions: O.btn({ label: 'Speichern', act: 'fristsave', kind: 'primary', big: true, why: why() }),
    });
  };

  const SHEETS = { eraseAll: eraseAllSheet, eraseEntry: eraseEntrySheet, retention: retentionSheet };

  const render = () => `
    ${O.head({ title: 'Kundendaten', sub: 'Auskunft und Löschung · nur Inhaber' })}
    <main class="page">
      ${notes()}
      ${searchPanel()}
      ${resultPanel()}
      ${retentionPanel()}
    </main>
    ${ui.sheet ? SHEETS[ui.sheet.kind]() : ''}`;

  // Auskunft als Datei (ADR 0066 F4). Der Dateiname trägt kein Personendatum.
  const FILE = 'auskunft-kundendaten-2026-10-16.json';
  const exportData = (r) => ({
    art: 'Auskunft über gespeicherte Kundendaten (Art. 15 DSGVO)',
    restaurant: 'Pizzeria Beispiel',
    erstellt: '2026-10-16T19:42:00+02:00',
    gesucht_nach: r.mode === 'phone' ? 'Rufnummer' : 'Bestellnummer',
    kundeneintrag: r.customer
      ? {
          name: r.customer.name,
          rufnummer: r.customer.phone,
          adresse: {
            strasse: r.customer.street,
            hausnummer: r.customer.house,
            postleitzahl: r.customer.postal,
            ort: r.customer.place,
            stockwerk: r.customer.floor || null,
          },
          gemerkt_seit: r.customer.since,
          letzte_bestellung: r.customer.lastOrder,
        }
      : null,
    bestellungen: r.orders.map((o) => ({
      bestellnummer: o.no,
      datum: o.at,
      uhrzeit: o.time,
      art: o.type,
      name: o.name,
      rufnummer: o.phone,
      adresse: o.address,
      notiz: o.note,
      notizen_zu_positionen: o.itemNotes,
    })),
    rueckrufe: r.callbacks.map((c) => ({
      datum: c.at,
      uhrzeit: c.time,
      erledigt: c.done ? c.at : null,
      erledigt_uhrzeit: c.done,
      grund: c.reason,
      name: c.name,
      rufnummer: c.phone,
      adresse: c.address,
      aufgenommene_positionen: c.items,
      hinweis: c.items ? DISHES_MISSING : null,
    })),
    hinweis: 'Belege (Datum, Gerichte, Beträge) werden 10 Jahre aufbewahrt und sind nicht Teil der Löschung.',
  });

  const runSearch = () => {
    const t = ui.term.trim();
    if (ui.mode === 'phone' && (t.replace(/\D/g, '').length < 6 || /[^\d\s+()/-]/.test(t))) {
      ui.error = 'Bitte die ganze Rufnummer eingeben, nur Ziffern.';
      return 'q-term';
    }
    if (ui.mode === 'order' && !/^\d{1,6}$/.test(t)) {
      ui.error = 'Bitte eine Bestellnummer aus Ziffern eingeben, zum Beispiel 0405.';
      return 'q-term';
    }
    ui.error = null;
    const now = Date.now();
    ui.searches = ui.searches.filter((x) => now - x < THROTTLE_MS);
    if (ui.searches.length >= SEARCH_LIMIT) {
      ui.status = 'throttled';
      ui.throttledUntil = now + THROTTLE_MS;
      setTimeout(() => {
        if (ui.status !== 'throttled') return;
        ui.status = ui.query ? 'done' : 'idle';
        app.paint();
        app.say('Suchen geht wieder.');
      }, THROTTLE_MS);
      return 'q-go';
    }
    ui.searches.push(now);
    ui.status = 'loading';
    ui.erased = null;
    ui.query = { mode: ui.mode, term: t };
    app.say('Sucht.');
    setTimeout(() => {
      ui.status = 'done';
      // Ein offenes Blatt behält den Fokus; sonst geht er auf die Überschrift des Ergebnisses.
      app.paint(ui.sheet ? undefined : 'h-result');
      app.say(summary(result()));
    }, LOAD_MS);
    return 'h-result';
  };

  const app = O.mount({
    ui,
    render,
    onInput(key, value) {
      if (ui.sheet && key in ui.sheet) ui.sheet[key] = value;
      else if (key === 'term') ui.term = value;
    },
    acts: {
      mode({ key }) {
        if (ui.mode !== key) {
          ui.mode = key;
          ui.term = '';
          ui.error = null;
        }
        return 'q-term';
      },
      search: runSearch,
      byphone({ no }) {
        const o = ORDERS.find((x) => x.no === no);
        ui.mode = 'phone';
        ui.term = window.fluvoPhone(o.phone);
        return runSearch();
      },
      newsearch() {
        ui.status = 'idle';
        ui.erased = null;
        ui.query = null;
        ui.term = '';
        return 'q-term';
      },
      download() {
        const blob = new Blob([JSON.stringify(exportData(result()), null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement('a'), { href: url, download: FILE });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        app.toast(`Datei ${FILE} gespeichert.`);
        return 'download';
      },
      eraseAll() {
        ui.sheet = { kind: 'eraseAll', back: 'erase-all' };
        return 'sheetclose';
      },
      eraseEntry() {
        ui.sheet = { kind: 'eraseEntry', back: 'erase-entry' };
        return 'sheetclose';
      },
      eraseAllYes() {
        const r = result();
        if (r.customer) r.customer.erased = true;
        for (const o of [...r.orders, ...r.callbacks]) o.erased = true;
        ui.erased = { mode: r.mode, customer: Boolean(r.customer), orders: r.orders.length, callbacks: r.callbacks.length };
        ui.sheet = null;
        ui.status = 'erased';
        ui.query = null;
        ui.term = '';
        app.say(`Kundendaten gelöscht.${r.orders.length ? ' Die Belege bleiben.' : ''}`);
        return 'h-result';
      },
      eraseEntryYes() {
        const r = result();
        r.customer.erased = true;
        ui.sheet = null;
        app.toast(`Kundeneintrag gelöscht. ${keptText(r)}`.trim());
        return 'h-result';
      },
      frist({ which, focusKey }) {
        const r = ui.retention;
        ui.sheet = {
          kind: 'retention',
          which,
          back: focusKey,
          months: String(which === 'customer' ? r.customerMonths : r.orderMonths),
          error: null,
        };
        return 'f-months';
      },
      fristsave() {
        const f = ui.sheet;
        const m = Number(f.months.trim());
        if (!/^\d{1,2}$/.test(f.months.trim()) || m < 1 || m > MAX_MONTHS) {
          f.error = `Bitte eine Zahl von 1 bis ${MAX_MONTHS} eingeben.`;
          return 'f-months';
        }
        if (f.which === 'customer') ui.retention.customerMonths = m;
        else ui.retention.orderMonths = m;
        const back = f.back;
        ui.sheet = null;
        app.toast(
          f.which === 'customer'
            ? `Gespeichert: Kundeneintrag ${m} Monate nach der letzten Bestellung.`
            : `Gespeichert: Kundendaten in Bestellungen ${m} Monate nach der Bestellung.`,
        );
        return back;
      },
    },
  });

  // Fokus bleibt im offenen Blatt: Tab und Umschalt+Tab kreisen. „inert“ allein reicht nicht, weil die
  // Explorations-Leiste des Prototyps außerhalb der Seite liegt.
  document.addEventListener('keydown', (e) => {
    const sheet = document.querySelector('#app .sheet');
    if (e.key !== 'Tab' || !sheet) return;
    const items = [...sheet.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const inside = sheet.contains(document.activeElement);
    if (e.shiftKey && (!inside || document.activeElement === first)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
      e.preventDefault();
      first.focus();
    }
  });

  // Enter im Suchfeld sucht; über den Knopf, damit eine Sperre (offline, gedrosselt) ihren Grund nennt.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'q-term') {
      e.preventDefault();
      document.querySelector('[data-focus-key="q-go"]')?.click();
    }
    if (e.target.id === 'f-months') {
      e.preventDefault();
      document.querySelector('[data-act="fristsave"]')?.click();
    }
  });
})();
