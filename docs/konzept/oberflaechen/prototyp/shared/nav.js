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

  // current: Schlüssel der Ansicht oder 'person' (Seite „Anmelden“). staff: { name, sinceLabel }.
  window.fluvoNav = (current, staff) => {
    document.body.classList.add('has-nav');
    const I = window.fluvoIcon;
    const views = VIEWS.map(
      (v) =>
        `<a class="btn nav__btn" href="${v.href}${keep}" title="${v.label}"${v.key === current ? ' aria-current="page"' : ''}>${I(v.icon)}<span class="visually-hidden">${v.label}</span></a>`,
    ).join('');
    const who = staff
      ? `<a class="btn nav__btn" href="../annahme-anmelden/index.html?state=wechsel${keep ? '&chrome=0' : ''}" title="${esc(staff.name)} · seit ${esc(staff.sinceLabel)}"${current === 'person' ? ' aria-current="page"' : ''}>${I('user')}<span class="visually-hidden">${esc(staff.name)}, angemeldet seit ${esc(staff.sinceLabel)}. Person wechseln oder abmelden</span></a>`
      : '';
    // Mittig nebeneinander in der Form des Umschalters, nur Symbole (Sirat 2026-10-18); der Name steht
    // für Vorleser unsichtbar im Link und als Tooltip.
    return `<nav class="nav" aria-label="Ansichten"><div class="seg">${views}${who}</div></nav>`;
  };
})();
