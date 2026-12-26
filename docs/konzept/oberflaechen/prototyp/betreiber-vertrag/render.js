// Kundenseite der Betreiber-Zentrale mit dem Vertrag: Block mit gültiger Fassung und Verlauf, einzelne Fassung, neue
// Fassung. Restaurant, Beträge und Satz sind erfunden. Zustände und Vertragsbeginn kommen im Produkt vom Server.
(function () {
  window.fluvoStates = [
    ['ohne', 'Ohne Vertrag'],
    ['erste', 'Erste Fassung'],
    ['verlauf', 'Mit Verlauf'],
    ['kuenftig', 'Beginnt erst'],
    ['gekuendigt', 'Gekündigt'],
    ['zurueck', 'Zurückgekehrt'],
    ['fehler', 'Fehler'],
    ['fassung', 'Eine Fassung'],
    ['neu', 'Formular: erste'],
    ['nachtrag', 'Formular: Nachtrag'],
    ['weitere', 'Formular: weitere'],
    ['geplant', 'Formular: nach der Pause'],
    ['davor', 'Formular: vor der ersten'],
    ['kuendigung', 'Formular: Kündigung vor Geplantem'],
    ['kuendigungsfrage', 'Frage: Geplantes mit kündigen'],
    ['eingabe', 'Eingabefehler'],
    ['konflikt', 'Zweites Fenster'],
  ];
  const state = new URLSearchParams(location.search).get('state') || 'ohne';
  const NAME = 'Testrestaurant Alpha';
  const TENANT = '7f3a0000-0000-4000-8000-000000000001';
  const NET = 'Alle Beträge netto, ohne Umsatzsteuer.';
  const ICON = {
    error: '<circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.01" />',
    check: '<path d="M4 12.5l5 5L20 6.5" />',
  };
  const icon = (name) =>
    `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[name]}</svg>`;
  const note = (kind, title, text) =>
    `<div class="notes start"><div class="note note--${kind}">${icon('error')}<div><b>${title}</b><span>${text}</span></div></div></div>`;

  // Name, Preis der Preisliste, im Vertrag gebucht zu; die Station trägt dazu eine Anzahl.
  const MODULES = [
    ['base', 'Basis', '11,11', '11,11'],
    ['kitchen', 'Küchenmanager', '22,22', '20,00'],
    ['kitchen_station', 'Weitere Küchenstation', '3,33', '3,33'],
    ['driver', 'Fahrermanager', '44,44', null],
    ['website', 'Website', '55,55', null],
    ['phone_ai', 'KI-Telefon', '0,00', '0,00'],
    ['whatsapp', 'WhatsApp', '0,00', null],
  ];

  // ---- Kundenseite ----
  const customer = (block) => `
    <h1>Kunde</h1>
    <p class="back"><a href="../betreiber-kunden/index.html">Alle Kunden</a></p>
    <div class="master" role="group" aria-label="Stammdaten"><dl>
      <div class="master__main"><dt>Name</dt><dd>${NAME}</dd></div>
      <div><dt>Kunde seit</dt><dd>03.11.2026</dd></div>
      <div><dt>Kennung</dt><dd>${TENANT}</dd></div>
    </dl></div>
    <section class="block" aria-labelledby="contract"><h2 id="contract">Vertrag</h2>${block}</section>`;
  const newButton = (text, target) => `<a class="btn btn--primary start" href="?state=${target}">${text}</a>`;

  const booked = () => {
    const rows = MODULES.filter(([, , , price]) => price !== null).map(([id, name, , price]) =>
      `<tr role="row"><th scope="row" role="rowheader">${name}</th><td role="cell" class="table__num" data-label="Preis im Monat">${id === 'kitchen_station' ? `2 × ${price}` : price} €</td></tr>`,
    );
    const open = MODULES.filter(([, , , price]) => price === null).map(([, name]) => name);
    return `
      <div class="table-wrap"><table class="table" role="table">
        <caption class="visually-hidden">Gebuchte Module, Preis je Monat, netto</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Gebuchtes Modul</th><th scope="col" role="columnheader" class="table__num">Preis im Monat</th></tr></thead>
        <tbody role="rowgroup">${rows.join('')}</tbody>
      </table></div>
      <p class="calm">Nicht gebucht: ${open.join(', ')}. ${NET}</p>`;
  };
  const facts = (first) => `
    <dl class="facts">${first.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}
      <div><dt>Provision KI-Bestellungen</dt><dd>1,23 %</dd></div>
      <div><dt>Mindestbetrag im Monat</dt><dd>12,34 €</dd></div>
      <div><dt>Einrichtung, einmalig</dt><dd>99,99 €</dd></div>
    </dl>`;
  const HISTORY = [
    ['01.02.2027', 'pausiert', 'ab 01.02.2027', '16.12.2026, 10:20'],
    ['16.12.2026', 'aktiv', 'gültig', '16.12.2026, 10:12'],
    ['16.12.2026', 'aktiv', 'ersetzt', '16.12.2026, 10:05'],
    ['01.12.2026', 'aktiv', 'abgelöst', '03.12.2026, 09:00'],
    ['03.11.2026', 'in Einrichtung', 'abgelöst', '03.11.2026, 09:00'],
  ];
  // Gekündigt und später zurückgekehrt: Es zählt der Beginn des neuen Vertrags; der erste bleibt im Verlauf.
  const RETURNED = [
    ['16.12.2026', 'aktiv', 'gültig', '14.12.2026, 10:12'],
    ['01.12.2026', 'gekündigt', 'abgelöst', '20.11.2026, 11:00'],
    ['03.11.2026', 'aktiv', 'abgelöst', '03.11.2026, 09:00'],
  ];
  const history = (rows) => `
    <div class="table-wrap"><table class="table" role="table">
      <caption>Verlauf</caption>
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Gültig ab</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader">Gültigkeit</th><th scope="col" role="columnheader" class="table__num">Angelegt</th></tr></thead>
      <tbody role="rowgroup">${rows.map(([from, status, version, made]) => `<tr role="row"><th scope="row" role="rowheader"><a class="table__link" href="?state=fassung">${from}</a></th><td role="cell" data-label="Status">${status}</td><td role="cell" data-label="Gültigkeit">${version}</td><td role="cell" class="table__num" data-label="Angelegt">${made}</td></tr>`).join('')}</tbody>
    </table></div>
    ${rows.some(([, , version]) => /ersetzt|abgelöst/.test(version)) ? '<p class="calm">Abgelöst: Eine Fassung mit späterem Datum gilt. Ersetzt: am selben Tag durch eine neuere berichtigt.</p>' : ''}`;
  const current = (rows, extra = '', start = rows.length > 1 ? '01.12.2026' : '16.12.2026') => `
    ${facts([['Status', 'aktiv'], ['Vertragsbeginn', start], ['Gültig ab', '16.12.2026']])}
    ${extra}${booked()}${newButton('Neue Fassung', 'weitere')}${history(rows)}`;

  // ---- Formular ----
  const field = (id, label, value, o = {}) => {
    const hints = o.hints || [];
    return `<div class="field"><label class="field__label" for="${id}">${label}${o.optional ? ' <span class="field__opt">· freiwillig</span>' : ''}</label><input class="field__input" id="${id}" ${o.type ? `type="${o.type}"` : `inputmode="${o.whole ? 'numeric' : 'decimal'}"`} value="${value}" ${o.error ? 'aria-invalid="true"' : ''} aria-describedby="${id}-err${hints.length ? ` ${id}-hint` : ''}" /><p class="field__error" id="${id}-err">${o.error || ''}</p>${hints.length ? `<p class="field__hint" id="${id}-hint">${hints.join(' ')}</p>` : ''}</div>`;
  };
  const moduleRow = ([id, name, listPrice, price], o) => {
    const on = id === 'base' || (o.later && price !== null) || (o.ticked || []).includes(id);
    const value = o.later && price !== null ? price : listPrice;
    const bad = o.bad && id === 'kitchen';
    const fields = `<div class="module__fields"${on ? '' : ' hidden'}>${field(`price-${id}`, `<span class="visually-hidden">${name}, </span>${id === 'kitchen_station' ? 'Preis je Station, in Euro' : 'Preis im Monat, in Euro'}`, bad ? '22.22' : value, { error: bad ? 'Betrag wie 12,50 eingeben.' : '' })}${id === 'kitchen_station' ? field('count', '<span class="visually-hidden">Weitere Küchenstation, </span>Anzahl', o.later ? '2' : '1', { whole: true }) : ''}</div>`;
    const head =
      id === 'base'
        ? `<p class="module__fixed">${name}<span class="visually-hidden">, </span>&nbsp;<span class="field__opt">· immer dabei</span></p>`
        : `<button type="button" class="check" role="checkbox" data-module="${id}" aria-checked="${on}"><span class="check__box" aria-hidden="true">${on ? icon('check') : ''}</span><span class="check__name">${name}${id === 'kitchen_station' ? '<span class="check__part">Nur mit Küchenmanager</span>' : ''}</span></button>`;
    return `<li><div class="module" role="group" aria-label="${name}">${head}${fields}</div></li>`;
  };
  const form = (o = {}) => `
    <h1>Vertrag</h1>
    <p class="back"><a href="?state=${o.later ? 'verlauf' : 'ohne'}">Zum Kunden</a></p>
    <form class="form" onsubmit="return false" aria-labelledby="f-title">
      <div class="form__group">
        <h2 class="form__title" id="f-title">${o.later ? 'Neue Fassung' : 'Erste Fassung'} für ${NAME}</h2>
        <p class="form__hint">${o.source} ${NET}</p>
        <div class="form__row">
          ${field('from', 'Gültig ab', o.from, { type: 'date', error: o.bad ? 'Datum fehlt oder ist ungültig.' : '', hints: o.fromHints })}
          <div class="field"><label class="field__label" for="status">Status</label><div class="field__box"><select class="field__input field__select" id="status" aria-describedby="status-hint">${['in Einrichtung', 'aktiv', 'pausiert', 'gekündigt'].map((s) => `<option${s === (o.status || 'aktiv') ? ' selected' : ''}>${s}</option>`).join('')}</select><svg class="icon field__chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></div><p class="field__hint" id="status-hint"></p></div>
        </div>
      </div>
      <div class="form__group" role="group" aria-labelledby="g-modules">
        <h2 class="form__title" id="g-modules">Gebuchte Module</h2>
        <p class="form__hint">Preise je Monat. 0,00 heißt gebucht und kostenlos.${o.later ? ' Neu angehakte Module bekommen den Preis aus der Preisliste.' : ''}</p>
        <ul class="modules">${MODULES.map((m) => moduleRow(m, o)).join('')}</ul>
      </div>
      <div class="form__group" role="group" aria-labelledby="g-rate">
        <h2 class="form__title" id="g-rate">Provision und Einrichtung</h2>
        <div class="form__row">${field('rate', 'Provision KI-Bestellungen, in Prozent', '1,23')}${field('setup', 'Einrichtung einmalig, in Euro', '99,99')}</div>
        <div class="form__row" id="minimum-row">${field('minimum', 'Mindestbetrag im Monat, in Euro', o.later ? '12,34' : '', { optional: true, hints: ['Liegt die Provision darunter, kommt die Differenz dazu.'] })}</div>
        <p class="calm" id="minimum-off" hidden>Einen Mindestbetrag gibt es nur mit KI-Telefon oder WhatsApp.</p>
      </div>
      <p class="calm">Eine Fassung lässt sich nicht ändern oder löschen. Berichtigen: neue Fassung mit demselben Datum anlegen.</p>
      ${o.conflict ? `${note('warning', 'Inzwischen gibt es eine neuere Fassung.', 'Diese hier wurde nicht angelegt. Erst den Verlauf ansehen, dann neu ausfüllen.')}<a class="btn start" href="?state=verlauf">Zum Kunden</a>` : ''}
      <button class="btn btn--primary btn--big start">Fassung anlegen</button>
    </form>`;

  const LIST = 'Vorausgefüllt mit der Preisliste, gültig ab 16.12.2026.';
  const VALID = 'Vorausgefüllt mit der am 16.12.2026 geltenden Fassung, gültig ab 16.12.2026.';
  const NEXT = 'Gilt nur, bis die Fassung ab 01.02.2027 beginnt. Diese bleibt unverändert.';
  const CANCEL_LATER = 'Danach gilt noch die Fassung ab 01.02.2027 (pausiert). Sie muss mit gekündigt werden; das wird vor dem Anlegen gefragt.';
  // Im Produkt als Blatt über dem Formular.
  const cancelQuestion = `<section class="block" aria-labelledby="q"><h2 id="q">Auch die spätere Fassung kündigen?</h2><p>Nach der Kündigung gilt noch die Fassung ab 01.02.2027 (pausiert). Bliebe sie, gälte der Vertrag ab dann wieder.</p><button class="btn btn--primary start">Mit kündigen</button><button class="btn start">Zurück zum Formular</button></section>`;
  const PAST = 'Liegt in der Vergangenheit: Die Fassung gilt rückwirkend.';
  const pages = {
    ohne: () => customer(`<p class="calm">Noch kein Vertrag. Die erste Fassung wird aus der Preisliste vorausgefüllt.</p>${newButton('Vertrag anlegen', 'neu')}`),
    erste: () => customer(current([HISTORY[1]])),
    verlauf: () => customer(current(HISTORY, '<p>Ab 01.02.2027 gilt eine neue Fassung: pausiert.</p>')),
    kuenftig: () => customer(`<p>Heute gilt noch keine Fassung. Die erste gilt ab 01.02.2027.</p>${newButton('Neue Fassung', 'weitere')}${history([['01.02.2027', 'aktiv', 'ab 01.02.2027', '16.12.2026, 10:20']])}`),
    gekuendigt: () => customer(`<p>Gekündigt: Seit 16.12.2026 besteht kein Vertrag mehr.</p>${newButton('Neue Fassung', 'weitere')}${history([['16.12.2026', 'gekündigt', 'gültig', '10.12.2026, 11:00'], HISTORY[3], HISTORY[4]])}`),
    zurueck: () => customer(current(RETURNED, '', '16.12.2026')),
    fehler: () => customer(`${note('error', 'Der Vertrag ist gerade nicht verfügbar.', 'Bitte erneut versuchen.')}<button class="btn start">Erneut versuchen</button>`),
    fassung: () => `<h1>Vertrag</h1><p class="back"><a href="?state=verlauf">Zum Kunden</a></p>
      <section class="block" aria-labelledby="v"><h2 id="v">Abgelöste Fassung für ${NAME}</h2>${facts([['Status', 'aktiv'], ['Gültig ab', '01.12.2026'], ['Angelegt', '03.12.2026, 09:00']])}${booked()}</section>`,
    neu: () => form({ source: LIST, from: '2026-12-16' }),
    nachtrag: () => form({ source: 'Für den 01.10.2026 gibt es keine Preisliste. Vorausgefüllt ist die heutige, gültig ab 16.12.2026.', from: '2026-10-01', fromHints: [PAST], ticked: ['kitchen'] }),
    weitere: () => form({ source: VALID, from: '2026-12-16', later: true, fromHints: ['Ab 16.12.2026 gibt es schon eine Fassung. Die neue ersetzt sie.', NEXT] }),
    geplant: () => form({ source: 'Vorausgefüllt mit der am 01.03.2027 geltenden Fassung, gültig ab 01.02.2027.', from: '2027-03-01', later: true, status: 'pausiert' }),
    davor: () => form({ source: 'Am 01.11.2026 gilt noch keine Fassung. Vorausgefüllt mit der ersten, gültig ab 03.11.2026.', from: '2026-11-01', later: true, status: 'in Einrichtung', fromHints: [PAST, 'Gilt nur, bis die Fassung ab 03.11.2026 beginnt. Diese bleibt unverändert.'] }),
    kuendigung: () => form({ source: VALID, from: '2026-12-16', later: true, status: 'gekündigt', fromHints: ['Ab 16.12.2026 gibt es schon eine Fassung. Die neue ersetzt sie.', CANCEL_LATER] }),
    kuendigungsfrage: () => pages.kuendigung() + cancelQuestion,
    eingabe: () => form({ source: VALID, from: '', later: true, bad: true }),
    konflikt: () => form({ source: VALID, from: '2026-12-16', later: true, conflict: true, fromHints: ['Ab 16.12.2026 gibt es schon eine Fassung. Die neue ersetzt sie.', NEXT] }),
  };
  document.getElementById('app').innerHTML = (pages[state] || pages.ohne)();

  // ---- Verhalten des Formulars ----
  const checks = [...document.querySelectorAll('.check[data-module]')];
  if (checks.length === 0) return;
  const of = (id) => checks.find((c) => c.dataset.module === id);
  const isOn = (id) => of(id).getAttribute('aria-checked') === 'true';
  const set = (id, on) => {
    const box = of(id);
    box.setAttribute('aria-checked', String(on));
    box.querySelector('.check__box').innerHTML = on ? icon('check') : '';
    box.nextElementSibling.hidden = !on;
  };
  const refresh = () => {
    if (!isOn('kitchen')) set('kitchen_station', false);
    if (isOn('kitchen')) of('kitchen_station').removeAttribute('aria-disabled');
    else of('kitchen_station').setAttribute('aria-disabled', 'true');
    const ai = isOn('phone_ai') || isOn('whatsapp');
    document.getElementById('minimum-row').hidden = !ai;
    document.getElementById('minimum-off').hidden = ai;
  };
  for (const box of checks)
    box.addEventListener('click', () => {
      if (box.getAttribute('aria-disabled') === 'true') return;
      set(box.dataset.module, box.getAttribute('aria-checked') !== 'true');
      refresh();
    });
  const HINTS = {
    'in Einrichtung': 'Der Kunde wird vorbereitet, der Betrieb läuft noch nicht.',
    aktiv: 'Der erste Tag mit „aktiv“ ist der Vertragsbeginn. Nach einer Kündigung zählt der neue.',
    pausiert: 'Der Vertrag ruht ab diesem Tag.',
    gekündigt: 'Ab diesem Tag besteht kein Vertrag mehr.',
  };
  const status = document.getElementById('status');
  const showHint = () => {
    document.getElementById('status-hint').textContent = HINTS[status.value];
  };
  status.addEventListener('change', showHint);
  showHint();
  refresh();
})();
