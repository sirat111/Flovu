// Prototyp K10 · Inhaber · Protokoll (FA-12, FA-18, FA-13, FA-23). Der Inhaber sieht, was geändert wurde:
// Person, Zeit, was. Vor allem das, was die Annahme mit ihren Betriebsrechten darf. Nur lesen. Bestellungen stehen
// mit Storno, Änderung, „nicht abgeholt“ und Preis von Hand darin; quittiert, übergeben und angelegt nicht. Eine
// Bestell-Zeile öffnet die Bestellung zum Lesen (eigene Adresse, keine Knöpfe zum Ändern): Positionen, Summe vom
// Server und der Verlauf mit Grund und Person.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const ICON = { orders: 'list', menu: 'book', time: 'clock', ki: 'phone', people: 'users' };
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['bestellung', 'Bestellung offen'],
    ['geloescht', 'Bestellung · Kundendaten gelöscht'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';
  const params = new URLSearchParams(location.search);

  const AREAS = [
    ['all', 'Alles'],
    ['orders', 'Bestellungen'],
    ['menu', 'Speisekarte'],
    ['time', 'Zeiten und Zonen'],
    ['ki', 'KI und Stopp'],
    ['people', 'Personen und Geräte'],
  ];

  const LOG = [
    { day: 'Fr 16.10.', at: '19:34', who: 'Jana', area: 'orders', order: '0412', what: 'Bestellung 0412 storniert: Kunde hat abgesagt', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '19:30', who: 'Mehmet', area: 'ki', what: 'Annahmestopp gesetzt: Keine Lieferung mehr', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '19:21', who: 'Mehmet', area: 'orders', order: '0398', what: 'Bestellung 0398 geändert (Fassung 2)', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '19:12', who: 'Jana', area: 'menu', what: 'Cola 0,33 l auf „momentan aus“ gestellt', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '18:52', who: 'Jana', area: 'orders', order: '0377', what: 'Bestellung 0377: Nicht abgeholt', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '18:40', who: 'Mehmet', area: 'time', what: 'Lieferzeit Zone 2 heute 60 statt 45 Min', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '18:15', who: 'Mehmet', area: 'orders', order: '0371', what: 'Gesamtpreis von Bestellung 0371 von Hand gesetzt', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '17:05', who: 'Jana', area: 'time', what: 'Do 24.12. als Feiertag eingetragen', role: 'Annahme' },
    { day: 'Do 15.10.', at: '21:48', who: 'Jana', area: 'menu', what: 'Pizza Hawaii von der Karte genommen', role: 'Annahme' },
    { day: 'Do 15.10.', at: '20:10', who: 'Jana', area: 'orders', order: '0344', what: 'Bestellung 0344 storniert: Kunde hat abgesagt', role: 'Annahme' },
    { day: 'Do 15.10.', at: '11:02', who: 'Sven', area: 'menu', what: 'Allergene von Pizza Salami geändert: Senf ergänzt', role: 'Inhaber', legal: true },
    { day: 'Do 15.10.', at: '10:58', who: 'Sven', area: 'menu', what: 'Steuersatz von Cola geändert: 7 % auf 19 %', role: 'Inhaber', legal: true },
    { day: 'Mi 14.10.', at: '18:21', who: 'Mehmet', area: 'ki', what: 'KI auf „sofort“ gestellt', role: 'Annahme' },
    { day: 'Mi 14.10.', at: '09:30', who: 'Sven', area: 'people', what: 'Tablet „Theke alt“ gesperrt', role: 'Inhaber' },
  ];

  // Lese-Ansicht einer Bestellung: dieselben Bausteine wie das Detailblatt der Annahme (Stand, Positionen, Summe,
  // Kunde, Verlauf), dazu je Schritt die Person. Beträge kommen im Produkt vom Server.
  const ORDERS = {
    '0412': {
      st: ['Storniert', 'st--cancelled'],
      sub: 'Abholung · von Hand · Eingang 19:02 · Ende 19:34 · Kunde hat abgesagt',
      day: 'Fr 16.10.',
      lines: [
        ['2×', 'Pizza Salami, groß', '', '23,00 €'],
        ['1×', 'Cola 0,33 l', '', '2,50 €'],
      ],
      sum: [['Zwischensumme', '25,50 €']],
      total: ['Summe', '25,50 €'],
      who: ['Erika Beispiel', '+49 30 23125 001', null],
      history: [
        ['19:02', 'Angelegt von Hand', 'Jana'],
        ['19:03', 'Quittiert', 'Jana'],
        ['19:34', 'Storniert · Kunde hat abgesagt', 'Jana'],
      ],
    },
    '0398': {
      st: ['In Arbeit', 'st--open'],
      sub: 'Lieferung · KI · Eingang 19:10 · fällig 19:55',
      day: 'Fr 16.10.',
      lines: [
        ['1×', 'Pizza Margherita, klein', '− Zwiebeln', '8,50 €'],
        ['1×', 'Tiramisu', '', '4,50 €'],
      ],
      sum: [
        ['Zwischensumme', '13,00 €'],
        ['Liefergebühr Zone 2', '2,50 €'],
      ],
      total: ['Summe', '15,50 €'],
      who: ['Max Muster', '+49 30 23125 002', 'Musterweg 4, Nordstadt'],
      history: [
        ['19:10', 'Angelegt über die KI', 'KI'],
        ['19:11', 'Quittiert', 'Mehmet'],
        ['19:21', 'Geändert (Fassung 2) · ohne Zwiebeln', 'Mehmet'],
      ],
    },
    '0377': {
      st: ['Nicht abgeholt', 'st--unpaid'],
      sub: 'Abholung · KI · Eingang 18:05 · Ende 18:52 · Nicht abgeholt',
      day: 'Fr 16.10.',
      lines: [['1×', 'Pizza Funghi, groß', '', '12,00 €']],
      sum: [['Zwischensumme', '12,00 €']],
      total: ['Summe', '12,00 €'],
      who: [null, '+49 30 23125 003', null],
      history: [
        ['18:05', 'Angelegt über die KI', 'KI'],
        ['18:06', 'Quittiert', 'Jana'],
        ['18:52', 'Nicht abgeholt', 'Jana'],
      ],
    },
    // Kundendaten gelöscht (ADR 0066 Abschnitt 4): Der Beleg bleibt, statt Name, Rufnummer und Adresse steht das Merkmal.
    '0344': {
      st: ['Storniert', 'st--cancelled'],
      sub: 'Lieferung · von Hand · Eingang 19:40 · Ende 20:10 · Kunde hat abgesagt',
      day: 'Do 15.10.',
      lines: [['1×', 'Pizza Funghi, groß', '', '12,00 €']],
      sum: [
        ['Zwischensumme', '12,00 €'],
        ['Liefergebühr Zone 1', '2,00 €'],
      ],
      total: ['Summe', '14,00 €'],
      erased: true,
      who: [null, null, null],
      history: [
        ['19:40', 'Angelegt von Hand', 'Jana'],
        ['19:41', 'Quittiert', 'Jana'],
        ['20:10', 'Storniert · Kunde hat abgesagt', 'Jana'],
      ],
    },
    '0371': {
      st: ['Übergeben', ''],
      sub: 'Abholung · von Hand · Eingang 18:15 · Ende 18:40',
      day: 'Fr 16.10.',
      lines: [
        ['3×', 'Pizza Salami, groß', '', '34,50 €'],
        ['3×', 'Cola 0,33 l', '', '7,50 €'],
      ],
      sum: [
        ['Zwischensumme', '42,00 €'],
        ['Berechnet', '42,00 €'],
      ],
      total: ['Gesamtpreis von Hand', '40,00 €'],
      who: ['Stammkunde Beispiel', null, null],
      history: [
        ['18:15', 'Angelegt von Hand · Gesamtpreis von Hand', 'Mehmet'],
        ['18:40', 'Übergeben', 'Mehmet'],
      ],
    },
  };

  const opened = params.get('bestellung') ?? (s === 'bestellung' ? '0412' : s === 'geloescht' ? '0344' : null);
  const ui = { sheet: null, online: s !== 'offline', area: 'all', order: opened && ORDERS[opened] ? opened : null };

  const row = (e) => {
    const main = `<span class="setrow__ic">${I(ICON[e.area])}</span><div class="setrow__main"><b>${esc(e.what)}</b><span>${e.at} · ${esc(e.who)}${e.legal ? ' · mit Warnung' : ''}</span></div>`;
    return e.order
      ? `<li><a class="setrow setrow--icon setrow--link" href="#" data-act="open" data-order="${esc(e.order)}" data-focus-key="order-${esc(e.order)}">${main}${I('chevron')}</a></li>`
      : `<li class="setrow setrow--icon">${main}</li>`;
  };

  const list = () => {
    const rows = s === 'leer' ? [] : LOG.filter((e) => ui.area === 'all' || e.area === ui.area);
    if (!rows.length)
      return `<p class="panel__hint" role="status">${s === 'leer' ? 'Noch nichts geändert.' : 'In diesem Bereich steht nichts.'}</p>`;
    const days = [...new Set(rows.map((e) => e.day))];
    return days
      .map(
        (d) => `
        <h3 class="form__title">${esc(d)}</h3>
        <ul class="setrows setrows--cols">${rows
          .filter((e) => e.day === d)
          .map(row)
          .join('')}</ul>`,
      )
      .join('');
  };

  const logPage = () => `
    ${O.head({ title: 'Protokoll' })}
    <main class="page">
      ${ui.online ? '' : `<div class="notes">${O.offlineNote()}</div>`}
      <section class="panel" aria-labelledby="h-log">
        <div class="panel__head"><h2 id="h-log">Änderungen ${O.gap('Bestell-Ereignisse im Protokoll und die Lese-Ansicht der Bestellung sind gebaut; KI und Stopp haben noch keine Ereignisse.')}</h2></div>
        <div class="chips" role="group" aria-label="Bereich wählen">${AREAS.map(([k, l]) =>
          O.pick({ label: l, act: 'area', data: { key: k }, key: `area-${k}`, on: ui.area === k }),
        ).join('')}</div>
        ${list()}
      </section>
    </main>`;

  // Nur lesen: kein „Ändern“, kein „Stornieren“, keine Notiz. Zurück führt ins Protokoll.
  const orderPage = (n) => {
    const o = ORDERS[n];
    return `
    ${O.head({ title: `Bestellung ${n}`, sub: `${o.day} · nur lesen`, back: { label: 'Protokoll', act: 'back' } })}
    <main class="page">
      ${ui.online ? '' : `<div class="notes">${O.offlineNote()}</div>`}
      <section class="panel" aria-labelledby="h-order">
        <h2 id="h-order" class="visually-hidden">Bestellung</h2>
        <p class="st ${o.st[1]}">${esc(o.st[0])}<small>${esc(o.sub)}</small></p>
        <ul class="lines" aria-label="Positionen">${o.lines
          .map(([q, name, small, sum]) => `<li><span>${q}</span><span>${esc(name)}${small ? `<small>${esc(small)}</small>` : ''}</span><span>${sum}</span></li>`)
          .join('')}</ul>
        <div class="sum">${o.sum.map(([l, v]) => `<span>${esc(l)}</span><span>${v}</span>`).join('')}<span class="total">${esc(o.total[0])}</span><span class="total">${o.total[1]}</span></div>
        <div class="who">
          <h3 class="visually-hidden">Kunde</h3>
          <p>${o.erased ? 'Kundendaten gelöscht' : o.who[0] ? esc(o.who[0]) : 'ohne Namen'}</p>
          ${o.who[1] ? `<p>${esc(o.who[1])}</p>` : ''}
          ${o.who[2] ? `<p>${esc(o.who[2])}</p>` : ''}
        </div>
      </section>
      <section class="panel" aria-labelledby="h-history">
        <div class="panel__head"><h2 id="h-history">Verlauf</h2></div>
        <ol class="history" role="list">${o.history
          .map(([t, what, who]) => `<li><time>${t}</time><span>${esc(what)}</span><span class="history__actor"><span class="visually-hidden">, durch </span>${esc(who)}</span></li>`)
          .join('')}</ol>
      </section>
    </main>`;
  };

  const render = () => (ui.order ? orderPage(ui.order) : logPage());

  O.mount({
    ui,
    render,
    acts: {
      area({ key }) {
        ui.area = key;
      },
      open({ order }) {
        ui.order = order;
        return 'back';
      },
      back() {
        const from = ui.order;
        ui.order = null;
        return `order-${from}`;
      },
    },
  });
})();
