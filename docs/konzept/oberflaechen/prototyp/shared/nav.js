// Navigationsleiste unten (Baustein NavBar im Design-System, Sirat 2026-10-18): mittig in Umschalter-Form, erst die Ansichten,
// daneben die angemeldete Person. Ansichten: „Bestellungen“ (offen) und „Heute“; weitere kommen in VIEWS dazu, sobald sie gebaut sind.
// Erfundene Ansichten zeigt die Leiste nicht. Die Bestellung von Hand bleibt ohne Leiste (eine Aufgabe,
// eigene Fußknöpfe und Eingangs-Leiste unten).
(function () {
  const VIEWS = [
    { key: 'orders', label: 'Bestellungen', icon: 'list', href: '../annahme-uebersicht/index.html' },
    // Alle Bestellungen des Geschäftstags, auch erledigte (AP-044, Sirat 2026-10-19).
    { key: 'today', label: 'Heute', icon: 'calendar', href: '../annahme-heute/index.html' },
  ];
  const keep = new URLSearchParams(location.search).get('chrome') === '0' ? '?chrome=0' : '';
  const esc = (s) => window.h.esc(s);

  // Zähler offener Rückrufe an „Bestellungen“ (dort stehen sie), in jeder Ansicht; 0 zeigt nichts, über 99 „99+“.
  const callsText = (n) => `${n} ${n === 1 ? 'offener Rückruf' : 'offene Rückrufe'}`;
  const count = (v, calls) =>
    v.key === 'orders' && calls > 0
      ? `<span class="nav__count" aria-hidden="true">${calls > 99 ? '99+' : calls}</span>`
      : '';
  const name = (v, calls) =>
    v.key === 'orders' && calls > 0 ? `${v.label}, ${callsText(calls)}` : v.label;

  // Bleibende Hinweise der Live-Meldung (ADR 0076): `waiting` wartende Bestellungen (nicht in der Übersicht, dort steht
  // die Bestellung schon in der Jetzt-Leiste), `ringing` klingelnde in der Übersicht, `sound: false` Ton vom Browser
  // gesperrt, `stale` Stand nicht abrufbar.
  // Solange es klingelt, steht „1 Minute stumm“ dabei: hält nur den Ton auf diesem Gerät an, quittiert nichts. Derselbe
  // Knopf schaltet wieder laut. In der Übersicht (`ringing` ohne `waiting`) schwebt er neben der Leiste.
  // Während stumm steht ein Satz dabei: im Hinweis unter dem Titel, sonst über dem Knopf.
  const QUIET_MS = 60_000;
  let quiet = false;
  let quietTimer = null;
  const quietLabel = () => (quiet ? 'Ton wieder an' : '1 Minute stumm');
  const quietText = () => (quiet ? '<span class="quiet__text">Ton ist kurz stumm.</span>' : '');
  const quietButton = () =>
    `<button type="button" class="btn" data-live="quiet" data-focus-key="live-quiet">${quietLabel()}</button>`;
  const note = (title, detail, act) =>
    `<div class="note note--warning">${window.fluvoIcon('alert')}<div><b>${title}</b>${detail}</div>${act ? `<div class="note__acts">${act}</div>` : ''}</div>`;
  const waitingText = (n) =>
    n === 1
      ? '1 neue Bestellung wartet auf Quittieren.'
      : `${n} neue Bestellungen warten auf Quittieren.`;
  // Liegt ein Blatt oder eine Rückfrage offen, ist alles dahinter inert. Klingelt es, steht der Hinweis deshalb auch
  // dort (Baustein .sheet-live), ohne „Zur Übersicht“: Niemand soll versehentlich eine Eingabe verlassen. In „Bestellung
  // ändern“ (`amend`) ebenso; in der App schwebt er dort im Kopf.
  let sheetNote = null;
  const sheetLive = (cls) =>
    `<div class="${cls}">${note(waitingText(sheetNote.count), sheetNote.sound ? quietText() : '', sheetNote.sound ? quietButton() : '')}</div>`;
  const fillSheet = () => {
    if (sheetNote === null) return;
    for (const head of document.querySelectorAll('[aria-modal="true"] .sheet__head'))
      if (!head.parentElement.querySelector('.sheet-live')) head.insertAdjacentHTML('afterend', sheetLive('sheet-live'));
  };
  new MutationObserver(fillSheet).observe(document.documentElement, { childList: true, subtree: true });
  window.fluvoLiveNotes = ({ waiting = 0, ringing = 0, sound = true, stale = null, amend = false }) => {
    const count = stale ? 0 : waiting || ringing;
    sheetNote = count > 0 ? { count, sound } : null;
    if (amend) return sheetNote === null ? '' : sheetLive('notes live-notes');
    const out = [];
    if (stale)
      out.push(
        note(
          'Neue Bestellungen erscheinen gerade nicht von selbst.',
          `<span>Stand von ${esc(stale)}. In der Übersicht „Neu laden“ tippen.</span>`,
        ),
      );
    else if (waiting > 0)
      out.push(
        note(
          waitingText(waiting),
          sound ? quietText() : '',
          `${sound ? quietButton() : ''}<button type="button" class="btn btn--attention" data-live="orders">Zur Übersicht</button>`,
        ),
      );
    if (!sound)
      out.push(
        note(
          'Ton ist aus. Neue Bestellungen klingeln nicht.',
          '',
          '<button type="button" class="btn" data-live="sound">Ton einschalten</button>',
        ),
      );
    const floating = ringing > 0 && sound && !stale ? `<div class="quiet">${quietText()}${quietButton()}</div>` : '';
    return (out.length ? `<div class="notes live-notes">${out.join('')}</div>` : '') + floating;
  };
  // Vorführ-Zustände, in allen Ansichten gleich benannt.
  window.fluvoLiveStates = {
    wartet: { waiting: 3 },
    tonaus: { sound: false },
    standalt: { stale: '19:41' },
  };
  // Schaltet an den stehenden Knöpfen um, damit der Fokus bleibt; ein neues Zeichnen der Seite liest `quiet`.
  const setQuiet = (on) => {
    clearTimeout(quietTimer);
    quiet = on;
    if (on) quietTimer = setTimeout(() => setQuiet(false), QUIET_MS);
    for (const button of document.querySelectorAll('[data-live="quiet"]')) {
      button.textContent = quietLabel();
      const title = button.closest('.note')?.querySelector(':scope > div');
      (title ?? button.parentElement).querySelector('.quiet__text')?.remove();
      if (title) title.insertAdjacentHTML('beforeend', quietText());
      else button.insertAdjacentHTML('beforebegin', quietText());
    }
  };
  // Im Prototyp spielt nichts; der Hinweis verschwindet wie in der App.
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('[data-live]');
    if (button?.dataset.live === 'orders') location.href = `${VIEWS[0].href}${keep}`;
    else if (button?.dataset.live === 'quiet') setQuiet(!quiet);
    else if (button) button.closest('.note').remove();
  });

  // current: Schlüssel der Ansicht oder 'person' (Seite „Anmelden“). staff: { name, sinceLabel }.
  // calls: offene Rückrufe.
  window.fluvoNav = (current, staff, calls = 0) => {
    document.body.classList.add('has-nav');
    const I = window.fluvoIcon;
    const views = VIEWS.map(
      (v) =>
        `<a class="btn nav__btn" href="${v.href}${keep}" title="${v.label}"${v.key === current ? ' aria-current="page"' : ''}>${I(v.icon)}${count(v, calls)}<span class="visually-hidden">${name(v, calls)}</span></a>`,
    ).join('');
    const who = staff
      ? `<a class="btn nav__btn" href="../annahme-anmelden/index.html?state=wechsel${keep ? '&chrome=0' : ''}" title="${esc(staff.name)} · seit ${esc(staff.sinceLabel)}"${current === 'person' ? ' aria-current="page"' : ''}>${I('user')}<span class="visually-hidden">${esc(staff.name)}, angemeldet seit ${esc(staff.sinceLabel)}. Person wechseln oder abmelden</span></a>`
      : '';
    // Mittig nebeneinander in der Form des Umschalters, nur Symbole (Sirat 2026-10-18); der Name steht
    // für Vorleser unsichtbar im Link und als Tooltip.
    return `<nav class="nav" aria-label="Ansichten"><div class="seg">${views}${who}</div></nav>`;
  };
})();
