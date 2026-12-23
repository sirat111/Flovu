// Prototyp · Rückruf-Zettel in der Übersicht (ADR 0074): Das Gespräch mit der Telefon-KI kam nicht weiter, ein Mensch
// ruft zurück. Eigener Abschnitt „Zurückrufen“ zwischen Jetzt-Leiste und Spalten; Details im Seitenblatt.
// Gezeigt werden nur Felder aus GET /api/callback-tickets: Grund, Zeit, Nummer, Entwurf, Bestellung, unvollständig.
// Namen der Gerichte löst die App aus der Karte auf. Alle Daten sind erfunden.
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;
  const UNDO_SECONDS = 5;
  const ARRIVES_AFTER_MS = 1500;

  const REASONS = {
    asked_for_human: 'Möchte mit einem Menschen sprechen',
    discount: 'Fragt nach einem Rabatt',
    change_or_cancel: 'Möchte ändern oder stornieren',
    complaint: 'Beschwerde',
    order_status: 'Fragt nach der eigenen Bestellung',
    allergy: 'Frage zu Allergenen',
    area_exception: 'Adresse außerhalb des Liefergebiets',
    minimum_exception: 'Unter dem Mindestbestellwert',
    not_understood: 'Von der KI nicht verstanden',
    language: 'Andere Sprache',
    large_order: 'Große Bestellung',
    technical: 'Technische Störung im Gespräch',
    preorder_too_far: 'Vorbestellung zu weit im Voraus',
    other: 'Anderes Anliegen',
  };
  const TYPES = { delivery: 'Lieferung', pickup: 'Abholung' };

  // Am längsten wartend zuerst, wie der Server sie liefert.
  const TICKETS = [
    {
      id: 'z1',
      reason: 'area_exception',
      at: '19:24',
      ageMin: 18,
      phone: '+49 30 23125 021',
      incomplete: false,
      draft: {
        type: 'delivery',
        name: 'Testkundin Beispiel',
        address: 'Probeweg 12, 99902 Teststadt',
        items: [
          [2, '23', 'Pizza Margherita', 'groß', 'ohne Zwiebeln'],
          [1, '53', 'Salat gemischt', null, ''],
        ],
      },
    },
    { id: 'z2', reason: 'complaint', at: '19:31', ageMin: 11, phone: '+49 151 5550 0123', incomplete: false, order: '0415' },
    {
      id: 'z3',
      reason: 'not_understood',
      at: '19:36',
      ageMin: 6,
      phone: '+49 30 23125 034',
      incomplete: true,
      draft: { type: 'pickup', name: null, address: null, items: [[1, '23a', 'Pizza Salami', 'klein', '']] },
    },
    { id: 'z4', reason: 'asked_for_human', at: '19:40', ageMin: 2, phone: null, incomplete: false },
    {
      id: 'z5',
      reason: 'discount',
      at: '19:41',
      ageMin: 1,
      phone: '+49 30 23125 047',
      incomplete: false,
      draft: {
        type: 'delivery',
        name: 'Testkunde Muster',
        address: 'Musterweg 4, 99901 Beispielstadt',
        // `delivery_address_remembered`: vom Server nachgeschlagen, der Anrufer hat sie nicht genannt.
        remembered: true,
        items: [[1, '23', 'Pizza Margherita', 'klein', '']],
      },
    },
  ];
  // Die längste Nummer, die der Server annimmt (17 Ziffern mit „00“).
  TICKETS.push({ id: 'z6', reason: 'language', at: '19:22', ageMin: 20, phone: '00999 000 111 222 333', incomplete: false });
  const RESOLVED = [
    { reason: 'allergy', phone: '+49 30 23125 008', doneLabel: 'heute 18:52' },
    { reason: 'large_order', phone: '+49 30 23125 012', doneLabel: 'gestern 20:10' },
  ];

  // Vorführ-Zustände: worauf die Seite darunter steht, welche Zettel offen sind, welches Blatt gleich offen ist.
  const ALL = ['z1', 'z2', 'z3', 'z4'];
  const SCENES = {
    rueckruf: { base: 'normal', ids: ALL },
    rueckrufeiner: { base: 'normal', ids: ['z1'] },
    rueckrufdetail: { base: 'normal', ids: ALL, open: 'z1' },
    rueckrufbestellung: { base: 'normal', ids: ALL, open: 'z2' },
    rueckrufunvollstaendig: { base: 'normal', ids: ALL, open: 'z3' },
    rueckrufgemerkt: { base: 'normal', ids: ['z4', 'z5'], open: 'z5' },
    rueckrufviele: { base: 'normal', ids: ALL, more: 12 },
    // Ein neuer Zettel kommt mit der nächsten Abfrage, während jemand arbeitet.
    rueckrufneu: { base: 'normal', ids: ['z1', 'z2'], arrives: 'z3' },
    rueckrufausland: { base: 'normal', ids: ['z6', 'z2'], open: 'z6' },
    rueckrufohnenummer: { base: 'normal', ids: ALL, open: 'z4' },
    rueckrufoffline: { base: 'offline', ids: ALL },
    rueckrufofflinedetail: { base: 'offline', ids: ALL, open: 'z1' },
    rueckruferledigt: { base: 'normal', ids: [] },
    rueckrufleer: { base: 'leer', ids: ['z1'] },
    // Betreiber-Zugriff (ADR 0075, Entwurf): Bestellungen sind offen, „Erledigt“ am Rückruf bleibt gesperrt. Ohne
    // Zettel mit Entwurf: Was „In Annahme übernehmen“ im Zugriff tut, ist noch nicht entworfen.
    zugriff: { base: 'normal', ids: ['z2', 'z4'] },
    zugriffrueckruf: { base: 'normal', ids: ['z2', 'z4'], open: 'z2' },
    zugriffrueckrufnur: { base: 'normal', ids: ['z2', 'z4'], open: 'z4' },
  };
  const access = window.fluvoAccess;
  const state = new URLSearchParams(location.search).get('state');
  const scene = SCENES[state] ?? null;
  const offline = scene?.base === 'offline';
  const offlineWhy = (t) =>
    `Keine Verbindung: ${t?.draft ? 'Übernehmen und Erledigen gehen' : 'Erledigen geht'} erst wieder mit Internet.${t?.phone ? ' Zurückrufen geht.' : ''}`;

  let open = scene ? TICKETS.filter((t) => scene.ids.includes(t.id)) : [];
  let done = scene ? [...RESOLVED] : [];
  let sheetId = scene?.open ?? null;
  let undo = null;
  let doneOpen = false;
  let fresh = null;
  let timer;

  const phoneText = (t) => (t.phone ? window.fluvoPhone(t.phone) : 'Keine Nummer');
  const ageText = (t) => (t.ageMin === 0 ? 'seit eben' : `seit ${t.ageMin} Min`);
  const plural = (n) => `${n} ${n === 1 ? 'offener Rückruf' : 'offene Rückrufe'}`;
  const telHref = (t) => `tel:${t.phone.replace(/[^+0-9]/g, '')}`;

  const row = (t) => `
    <li class="row row--call" data-selected="${sheetId === t.id}">
      <span class="row__no">${I('phone')}</span>
      <span class="row__who"><span class="call__phone">${esc(phoneText(t))}</span>${t.draft?.name ? `<span class="row__addr">${esc(t.draft.name)}</span>` : ''}</span>
      <span class="row__sub">${fresh === t.id ? '<span class="is-ack">neu</span> · ' : ''}${esc(REASONS[t.reason])} · ${ageText(t)}${t.order ? ` · <span class="is-info">Bestellung ${t.order}</span>` : ''}${t.incomplete ? ' · <span class="is-ack">Angaben unvollständig</span>' : ''}</span>
      <span class="row__act"><button type="button" class="btn" data-act="cb-open" data-cb="${t.id}" data-focus-key="sel-${t.id}">Ansehen<span class="visually-hidden">: Rückruf von ${t.at}, ${esc(phoneText(t))}, ${esc(REASONS[t.reason])}</span></button></span>
    </li>`;

  const section = () =>
    open.length
      ? `
    <section class="calls" aria-labelledby="h-calls">
      <div class="lane lane--calls">
        <div class="lane__head">${I('phone')}<h2 id="h-calls">Zurückrufen</h2><span class="lane__count" aria-hidden="true">${open.length + (scene.more ?? 0)}</span><span class="visually-hidden">${plural(open.length + (scene.more ?? 0))}</span></div>
        ${scene.more ? `<p class="calls__more">Dazu ${scene.more} ältere offene Rückrufe, hier nicht gezeigt.</p>` : ''}
        <ul class="rows rows--calls">${open.map(row).join('')}</ul>
      </div>
    </section>`
      : '';

  const doneList = () =>
    done.length
      ? `<details class="calls__done"${doneOpen ? ' open' : ''}><summary data-focus-key="cb-donelist">Erledigte Rückrufe der letzten 7 Tage: ${done.length}</summary><ul>${done
          .map((t) => `<li>${esc(phoneText(t))} · ${esc(REASONS[t.reason])} · erledigt ${esc(t.doneLabel)}</li>`)
          .join('')}</ul></details>`
      : '';

  const lines = (d) =>
    d.items.length
      ? `<ul class="lines">${d.items
          .map(
            ([n, no, name, size, extra]) =>
              `<li><span>${n}×</span><span>${esc(no)} ${esc(name)}${size ? `, ${esc(size)}` : ''}${extra ? `<small>${esc(extra)}</small>` : ''}</span></li>`,
          )
          .join('')}</ul>`
      : '';

  // Haupthandlung: mit Entwurf „In Annahme übernehmen“, mit Bestellung „Bestellung ansehen“, sonst „Erledigt“.
  const actions = (t) => {
    const off = offline ? ' aria-disabled="true" aria-describedby="cb-why"' : '';
    // Im Betreiber-Zugriff ist nur „Erledigt“ gesperrt; Grund und Knopf stehen als Paar eng beieinander.
    const paired = (html) => (offline ? html : access.pair('cb-lock', html));
    const resolve = (big) =>
      `<button type="button" class="btn${big ? ' btn--primary btn--big' : ''}" data-act="cb-done" data-cb="${t.id}" data-focus-key="cb-done"${off || access.lock('cb-lock')}>${I('check')}Erledigt</button>`;
    const main = t.order
      ? `<button type="button" class="btn btn--primary btn--big" data-act="cb-order" data-order="${t.order}" data-focus-key="cb-order">Bestellung ${t.order} ansehen</button>`
      : t.draft
        ? `<button type="button" class="btn btn--primary btn--big" data-act="cb-take" data-cb="${t.id}" data-focus-key="cb-take"${off}>In Annahme übernehmen</button>`
        : '';
    return `
      <div class="sheet__actions">
        ${main || paired(resolve(true))}
        ${main ? paired(`<div class="secondary">${resolve(false)}</div>`) : ''}
      </div>`;
  };

  const sheet = () => {
    const t = open.find((x) => x.id === sheetId);
    if (!t) return '';
    const d = t.draft;
    return `
    <button type="button" class="scrim" data-act="cb-close" tabindex="-1" aria-hidden="true"></button>
    <div class="sheet sheet--line sheet--call" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="cb-reason">
      <div class="sheet__head">
        <h2 id="sheet-title">Rückruf von ${t.at}</h2>
        <button type="button" class="btn sheet__close" data-act="cb-close" data-no="${t.id}" data-focus-key="cb-close">Schließen</button>
      </div>
      <p class="call__why" id="cb-reason"><b>${esc(REASONS[t.reason])}</b><span>wartet ${ageText(t)}</span>${t.incomplete ? '<span class="visually-hidden">, Angaben unvollständig</span>' : ''}</p>
      ${offline ? `<p class="blocked" id="cb-why">${offlineWhy(t)}</p>` : ''}
      ${
        t.phone
          ? `<a class="btn call__dial" href="${telHref(t)}" data-focus-key="cb-dial">${I('phone')}<span class="visually-hidden">Anrufen: </span>${esc(phoneText(t))}</a>`
          : `<div class="note note--info">${I('info')}<div><b>Keine Nummer</b><span>Die Nummer war unterdrückt, und es wurde keine genannt. Ein Rückruf ist nicht möglich.</span></div></div>`
      }
      ${t.incomplete ? `<div class="note note--warning">${I('alert')}<div><b>Angaben unvollständig</b><span>Etwas fehlt oder war nicht lesbar. Alles noch einmal durchgehen.</span></div></div>` : ''}
      ${
        d
          ? `<section class="call__draft" aria-labelledby="cb-draft">
              <h3 class="form__title" id="cb-draft">Bisher aufgenommen${d.type ? ` · ${TYPES[d.type]}` : ''}</h3>
              ${lines(d)}
              <div class="who">
                <p>${I('user')}<span>${d.name ? esc(d.name) : 'ohne Namen'}</span></p>
                ${d.address ? `<p>${I('pin')}<span>${esc(d.address)}</span></p>` : ''}
                ${d.remembered ? `<p class="ordernote">${I('alert')}<span>Gemerkte Adresse, vom Anrufer nicht genannt: abfragen, nicht vorlesen.</span></p>` : ''}
                <p class="ordernote">${I('note')}<span>Sonderwünsche sind nicht übernommen – bitte nachfragen.</span></p>
              </div>
            </section>`
          : t.order
            ? `<p class="call__hint">Aus diesem Gespräch ist Bestellung ${t.order} entstanden. Name, Adresse und Gerichte stehen dort.</p>`
            : '<p class="call__hint">Das Gespräch endete, bevor etwas aufgenommen war.</p>'
      }
      ${actions(t)}
    </div>`;
  };

  const toast = () =>
    undo
      ? `<div class="toast toast--undo toast--call"><span aria-hidden="true">Rückruf erledigt.</span><button type="button" class="btn toast__undo" data-act="cb-undo" data-focus-key="cb-undo">Rückgängig<span class="visually-hidden">: Rückruf wieder öffnen</span></button></div>`
      : '';

  const app = () => window.fluvoApp;
  const chrome = new URLSearchParams(location.search).get('chrome') === '0' ? '&chrome=0' : '';
  const focusAfter = (selector) => setTimeout(() => document.querySelector(selector)?.focus(), 0);
  // Wohin der Fokus geht, wenn sein Platz verschwindet: das offene Blatt, sonst der nächste Rückruf, sonst die nächste
  // Sache, zuletzt die Überschrift.
  const rescueFocus = () => {
    const h1 = document.querySelector('h1');
    if (h1) h1.tabIndex = -1;
    const target = ['.sheet__close', '.rows--calls .btn', '.now button', '.row__open']
      .map((s) => document.querySelector(s))
      .find(Boolean);
    (target ?? h1)?.focus();
  };
  // Nur die Meldung geht, nichts wird neu gezeichnet: Wer gerade liest, verliert seinen Platz nicht. Steht der
  // Tastatur-Fokus auf „Rückgängig“, wartet die Frist (WCAG 2.2.1); nach einem Tipp mit dem Finger läuft sie.
  const closeUndo = (whenFree = false) => {
    if (!undo) return;
    const toastEl = document.querySelector('.toast--call');
    clearTimeout(timer);
    if (whenFree && toastEl?.querySelector(':focus-visible')) {
      timer = setTimeout(() => closeUndo(true), 1000);
      return;
    }
    const inToast = toastEl?.contains(document.activeElement);
    undo = null;
    toastEl?.remove();
    if (inToast) rescueFocus();
  };
  document.addEventListener(
    'toggle',
    (e) => {
      if (e.target.matches?.('.calls__done')) doneOpen = e.target.open;
    },
    true,
  );
  // Ohne Nummer und Namen: Die Ansage hört jeder im Raum.
  if (scene?.arrives)
    setTimeout(() => {
      const t = { ...TICKETS.find((x) => x.id === scene.arrives), at: '19:42', ageMin: 0 };
      open = [...open, t];
      fresh = t.id;
      app().repaint();
      app().announce(`Neuer Rückruf: ${REASONS[t.reason]}. ${plural(open.length)}.`);
    }, ARRIVES_AFTER_MS);

  let keyHeld = false;
  document.addEventListener('keydown', (e) => (keyHeld = e.repeat), true);
  document.addEventListener('keyup', () => (keyHeld = false), true);

  // Vor dem Klick der Seite (Capture): nur der eigene Zustand ändert sich, gezeichnet wird danach von app.js.
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest?.('[data-act^="cb-"]');
      if (!el) return;
      const { act, cb } = el.dataset;
      // Eine gehaltene Taste löst sonst gleich den nächsten Knopf aus.
      if (e.detail === 0 && keyHeld) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (act === 'cb-open') {
        sheetId = cb;
        if (fresh === cb) fresh = null;
      }
      if (act === 'cb-close') sheetId = null;
      if (el.getAttribute('aria-disabled') === 'true') {
        app().announce(offline ? offlineWhy(open.find((x) => x.id === sheetId)) : access.WHY);
        return;
      }
      if (act === 'cb-take') {
        const t = open.find((x) => x.id === cb);
        location.href = `../annahme-bestellung/index.html?type=${t.draft.type ?? 'delivery'}${chrome}`;
      }
      if (act === 'cb-order') location.href = `index.html?open=${el.dataset.order}${chrome}`;
      // Erledigt gilt endgültig (ADR 0074 B4): 5 Sekunden „Rückgängig“, erst danach geht es an den Server.
      if (act === 'cb-done') {
        const t = open.find((x) => x.id === cb);
        app().closeToast();
        undo = { ticket: t, at: open.indexOf(t) };
        open = open.filter((x) => x !== t);
        done = [{ ...t, doneLabel: 'eben' }, ...done];
        sheetId = null;
        app().announce('Rückruf erledigt. Rückgängig möglich.');
        clearTimeout(timer);
        timer = setTimeout(() => closeUndo(true), UNDO_SECONDS * 1000);
        focusAfter('[data-focus-key="cb-undo"]');
      }
      if (act === 'cb-undo' && undo) {
        const { ticket, at } = undo;
        clearTimeout(timer);
        open = [...open.slice(0, at), ticket, ...open.slice(at)];
        done = done.slice(1);
        undo = null;
        app().announce('Rückruf wieder offen.');
        // Liegt ein anderes Blatt offen, bleibt der Fokus dort.
        focusAfter(sheetId ? '.sheet__close' : `[data-focus-key="sel-${ticket.id}"]`);
      }
    },
    true,
  );

  window.fluvoCallbacks = {
    base: scene?.base ?? null,
    states: [
      ['rueckruf', 'Rückruf · vier offen'],
      ['rueckrufeiner', 'Rückruf · einer offen'],
      ['rueckrufdetail', 'Rückruf · mit Entwurf'],
      ['rueckrufbestellung', 'Rückruf · mit Bestellung'],
      ['rueckrufunvollstaendig', 'Rückruf · unvollständig'],
      ['rueckrufgemerkt', 'Rückruf · gemerkte Adresse'],
      ['rueckrufviele', 'Rückruf · mehr als die Liste zeigt'],
      ['rueckrufneu', 'Rückruf · kommt gerade herein'],
      ['rueckrufausland', 'Rückruf · lange Nummer'],
      ['rueckrufohnenummer', 'Rückruf · ohne Nummer'],
      ['rueckrufoffline', 'Rückruf · kein Netz'],
      ['rueckrufofflinedetail', 'Rückruf · kein Netz, Blatt'],
      ['rueckruferledigt', 'Rückruf · alle erledigt'],
      ['rueckrufleer', 'Rückruf · sonst nichts offen'],
      ['zugriff', 'Betreiber-Zugriff · Balken'],
      ['zugriffrueckruf', 'Betreiber-Zugriff · eine Handlung gesperrt'],
      ['zugriffrueckrufnur', 'Betreiber-Zugriff · einzige Handlung gesperrt'],
    ],
    section,
    waiting: () => open.length > 0,
    // Auch die älteren, die der Server nur zählt (Zähler an der Leiste).
    count: () => open.length + (scene?.more ?? 0),
    closeUndo,
    doneList,
    sheet,
    toast,
  };
})();
