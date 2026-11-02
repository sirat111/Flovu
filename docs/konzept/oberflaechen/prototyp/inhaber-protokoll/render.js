// Prototyp K10 · Inhaber · Protokoll (FA-12, FA-18, FA-13, FA-23). Der Inhaber sieht, was geändert wurde:
// Person, Zeit, was. Vor allem das, was die Annahme mit ihren Betriebsrechten darf. Nur lesen. Das
// Protokoll ist nicht das Event-Log einer Bestellung; Storno und Verlauf stehen an der Bestellung selbst.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const ICON = { menu: 'book', time: 'clock', ki: 'phone', people: 'users' };
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  const AREAS = [
    ['all', 'Alles'],
    ['menu', 'Speisekarte'],
    ['time', 'Zeiten und Zonen'],
    ['ki', 'KI und Stopp'],
    ['people', 'Personen und Geräte'],
  ];

  const LOG = [
    { day: 'Fr 16.10.', at: '19:30', who: 'Mehmet', area: 'ki', what: 'Annahmestopp gesetzt: Keine Lieferung mehr', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '19:12', who: 'Jana', area: 'menu', what: 'Cola 0,33 l auf „momentan aus“ gestellt', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '18:40', who: 'Mehmet', area: 'time', what: 'Lieferzeit Zone 2 heute 60 statt 45 Min', role: 'Annahme' },
    { day: 'Fr 16.10.', at: '17:05', who: 'Jana', area: 'time', what: 'Do 24.12. als Feiertag eingetragen', role: 'Annahme' },
    { day: 'Do 15.10.', at: '21:48', who: 'Jana', area: 'menu', what: 'Pizza Hawaii von der Karte genommen', role: 'Annahme' },
    { day: 'Do 15.10.', at: '11:02', who: 'Sven', area: 'menu', what: 'Allergene von Pizza Salami geändert: Senf ergänzt', role: 'Inhaber', legal: true },
    { day: 'Do 15.10.', at: '10:58', who: 'Sven', area: 'menu', what: 'Steuersatz von Cola geändert: 7 % auf 19 %', role: 'Inhaber', legal: true },
    { day: 'Mi 14.10.', at: '18:21', who: 'Mehmet', area: 'ki', what: 'KI auf „sofort“ gestellt', role: 'Annahme' },
    { day: 'Mi 14.10.', at: '09:30', who: 'Sven', area: 'people', what: 'Tablet „Theke alt“ gesperrt', role: 'Inhaber' },
  ];

  const ui = { sheet: null, online: s !== 'offline', area: 'all' };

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
          .map(
            (e) => `<li class="setrow setrow--icon"><span class="setrow__ic">${I(ICON[e.area])}</span><div class="setrow__main"><b>${esc(e.what)}</b><span>${e.at} · ${esc(e.who)}${e.legal ? ' · mit Warnung' : ''}</span></div></li>`,
          )
          .join('')}</ul>`,
      )
      .join('');
  };

  const render = () => `
    ${O.head({ title: 'Protokoll' })}
    <main class="page">
      ${ui.online ? '' : `<div class="notes">${O.offlineNote()}</div>`}
      <section class="panel" aria-labelledby="h-log">
        <div class="panel__head"><h2 id="h-log">Änderungen ${O.gap('Lese-Route für das Inhaber-Protokoll fehlt; Ereignisse für Speisekarte, Zeiten, KI und Stopp sind noch nicht gebaut.')}</h2></div>
        <div class="chips" role="group" aria-label="Bereich wählen">${AREAS.map(([k, l]) =>
          O.pick({ label: l, act: 'area', data: { key: k }, key: `area-${k}`, on: ui.area === k }),
        ).join('')}</div>
        ${list()}
      </section>
    </main>`;

  O.mount({
    ui,
    render,
    acts: {
      area({ key }) {
        ui.area = key;
      },
    },
  });
})();
