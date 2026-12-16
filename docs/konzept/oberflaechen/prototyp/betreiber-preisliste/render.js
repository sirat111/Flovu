// Preisliste der Betreiber-Zentrale: Übersicht mit Stichtag, einzelne Fassung, neue Fassung. Alle Beträge und der
// Satz sind erfunden. Beträge und Zustände kommen im Produkt vom Server; hier stehen sie fest.
(function () {
  window.fluvoStates = [
    ['normal', 'Übersicht'],
    ['vorher', 'Vor der ersten Fassung'],
    ['leer', 'Leer'],
    ['fehler', 'Fehler'],
    ['fassung', 'Eine Fassung'],
    ['neu', 'Neue Fassung'],
    ['eingabe', 'Eingabefehler'],
  ];
  const state = new URLSearchParams(location.search).get('state') || 'normal';
  const MODULES = [
    ['Basis', '11,11'],
    ['Küchenmanager', '22,22'],
    ['Weitere Küchenstation', '3,33'],
    ['Fahrermanager', '44,44'],
    ['Website', '55,55'],
    ['KI-Telefon', '0,00'],
    ['WhatsApp', '0,00'],
  ];
  const VERSIONS = [
    ['01.02.2027', 'ab 01.02.2027', '16.12.2026, 10:20'],
    ['16.12.2026', 'gültig', '16.12.2026, 10:12'],
    ['16.12.2026', 'ersetzt', '16.12.2026, 10:05'],
    ['01.12.2026', 'abgelöst', '01.12.2026, 09:00'],
  ];
  const NET = 'Alle Beträge netto, ohne Umsatzsteuer.';
  const error = (t, s) =>
    `<div class="note note--error"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.01" /></svg><div><b>${t}</b><span>${s}</span></div></div>`;
  const terms = (from) => `
    <dl class="facts">
      <div><dt>Gültig ab</dt><dd>${from}</dd></div>
      <div><dt>Provision KI-Bestellungen</dt><dd>1,23 %</dd></div>
      <div><dt>Einrichtung, einmalig</dt><dd>99,99 €</dd></div>
    </dl>
    <div class="table-wrap"><table class="table" role="table">
      <caption class="visually-hidden">Preis je Modul und Monat, netto</caption>
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Modul</th><th scope="col" role="columnheader" class="table__num">Preis im Monat</th></tr></thead>
      <tbody role="rowgroup">${MODULES.map(([m, c]) => `<tr role="row"><th scope="row" role="rowheader">${m}</th><td role="cell" class="table__num" data-label="Preis im Monat">${c} €</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="quiet">${NET}</p>`;
  const newButton = '<a class="btn btn--primary start" href="?state=neu">Neue Fassung</a>';
  const overview = (result) => `
    <h1>Preisliste</h1>
    ${newButton}
    <section class="block" aria-labelledby="day">
      <h2 id="day">Preise am Stichtag</h2>
      <form class="onday" onsubmit="return false">
        <div class="field"><label class="field__label" for="on">Stichtag</label><input class="field__input" id="on" type="date" value="${state === 'vorher' ? '2026-11-30' : '2026-12-16'}" /></div>
        <button class="btn">Anzeigen</button>
      </form>
      ${result}
    </section>
    <div class="table-wrap"><table class="table" role="table">
      <caption>Alle Fassungen</caption>
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Gültig ab</th><th scope="col" role="columnheader">Zustand</th><th scope="col" role="columnheader" class="table__num">Angelegt</th></tr></thead>
      <tbody role="rowgroup">${VERSIONS.map(([f, s, c]) => `<tr role="row"><th scope="row" role="rowheader"><a class="table__link" href="?state=fassung">${f}</a></th><td role="cell" data-label="Zustand">${s}</td><td role="cell" class="table__num" data-label="Angelegt">${c}</td></tr>`).join('')}</tbody>
    </table></div>`;
  const back = '<p class="back"><a href="?state=normal">Zur Preisliste</a></p>';
  const money = (id, label, value, message) => `
    <div class="field"><label class="field__label" for="${id}">${label}</label><input class="field__input" id="${id}" inputmode="decimal" value="${value}" ${message ? 'aria-invalid="true"' : ''} aria-describedby="${id}-err" /><p class="field__error" id="${id}-err">${message || ''}</p></div>`;
  const form = (bad) => `
    <h1>Fassung</h1>${back}
    <form class="form" onsubmit="return false">
      <div class="form__group">
        <h2 class="form__title">Neue Fassung</h2>
        <p class="form__hint">Vorausgefüllt mit der Fassung ab 01.02.2027. ${NET}</p>
        <div class="form__row">
          <div class="field"><label class="field__label" for="from">Gültig ab</label><input class="field__input" id="from" type="date" min="2026-12-16" value="${bad ? '2026-12-15' : '2026-12-16'}" ${bad ? 'aria-invalid="true"' : ''} aria-describedby="from-err from-hint" /><p class="field__error" id="from-err">${bad ? 'Nur heute oder später.' : ''}</p><p class="field__hint" id="from-hint">Heute oder später.</p></div>
        </div>
      </div>
      <div class="form__group" role="group" aria-labelledby="g-modules">
        <h2 class="form__title" id="g-modules">Preis je Modul und Monat, in Euro</h2>
        <div class="form__row">${MODULES.map(([m, c], i) => money(`m${i}`, m, bad && i === 1 ? '22.22' : c, bad && i === 1 ? 'Betrag wie 12,50 eingeben.' : '')).join('')}</div>
      </div>
      <div class="form__group" role="group" aria-labelledby="g-rate">
        <h2 class="form__title" id="g-rate">Provision und Einrichtung</h2>
        <div class="form__row">${money('rate', 'Provision KI-Bestellungen, in Prozent', '1,23')}${money('setup', 'Einrichtung einmalig, in Euro', '99,99')}</div>
      </div>
      <p class="quiet">Eine Fassung lässt sich nicht ändern oder löschen. Berichtigen: neue Fassung mit demselben Datum anlegen.</p>
      <button class="btn btn--primary btn--big start">Fassung anlegen</button>
    </form>`;
  const pages = {
    normal: () => overview(terms('16.12.2026')),
    vorher: () => overview('<p class="quiet">Am 30.11.2026 galt noch keine Fassung.</p>'),
    leer: () => `<h1>Preisliste</h1><div class="empty"><h2>Noch keine Preisliste.</h2><p>Lege die erste Fassung an. Verträge werden später daraus abgeleitet.</p></div>${newButton}`,
    fehler: () => `<h1>Preisliste</h1><div class="notes start">${error('Die Preisliste ist gerade nicht verfügbar.', 'Bitte erneut versuchen.')}</div><button class="btn start">Erneut versuchen</button>`,
    fassung: () => `<h1>Fassung</h1>${back}<section class="block" aria-labelledby="v"><h2 id="v">Gültig</h2>${terms('16.12.2026')}</section>`,
    neu: () => form(false),
    eingabe: () => form(true),
  };
  document.getElementById('app').innerHTML = (pages[state] || pages.normal)();
})();
