// Vergleich für die gewählte Änderung am Baustein Notice: der Nebenknopf im Hinweis heute und neu mit Rand
// (../shared/baustein-entwurf.css). Nur Anschauung, die Knöpfe tun nichts. Die Texte der Hinweise stammen aus
// den Seiten des Prototyps.
(function () {
  const I = window.fluvoIcon;
  const params = new URLSearchParams(location.search);
  const keep = params.get('chrome') === '0' ? '&chrome=0' : '';

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  window.fluvoStates = [['vergleich', 'Vergleich']];

  const VARIANTS = [
    ['', 'Heute'],
    ['rand', 'Neu · Rand in der Farbe des Hinweises'],
  ];

  const CASES = [
    {
      title: 'Blauer Hinweis',
      sub: 'Betreiber-Zugriff in der Restaurant-App.',
      note: `<div class="note note--info">${I('info')}<div><b>Betreiber-Zugriff auf Pizzeria Beispiel.</b> <span>Was du änderst, steht dort als „Betreiber“ im Verlauf.</span> <span>Der Zugriff endet spätestens 20:30.</span> <span>Er endet früher, wenn deine Anmeldung im Betreiber-Bereich abläuft.</span></div><div class="note__acts"><button type="button" class="btn">Zugriff beenden</button></div></div>`,
    },
    {
      title: 'Gelber Hinweis',
      sub: 'Neue Bestellung wartet. Der Knopf „Zur Übersicht“ ist ein Aufmerksamkeitsknopf und bleibt, wie er ist.',
      note: `<div class="note note--warning">${I('alert')}<div><b>1 neue Bestellung wartet auf Quittieren.</b></div><div class="note__acts"><button type="button" class="btn">1 Minute stumm</button><button type="button" class="btn btn--attention">Zur Übersicht</button></div></div>`,
    },
    {
      title: 'Roter Hinweis',
      sub: 'Etwas hat nicht geklappt.',
      note: `<div class="note note--error">${I('error')}<div><b>Angebote nicht geladen</b><span>Der Server hat nicht geantwortet. Die Annahme rechnet trotzdem mit den gespeicherten Angeboten.</span></div><div class="note__acts"><button type="button" class="btn">Erneut laden</button></div></div>`,
    },
    {
      title: 'Gesperrter Knopf im Hinweis',
      sub: 'Ohne Verbindung ist „Erneut versuchen“ gesperrt.',
      note: `<div class="note note--error">${I('error')}<div><b>Kombis nicht geladen</b><span>Der Server hat nicht geantwortet. Die Annahme kann die gespeicherten Kombis trotzdem wählen.</span></div><div class="note__acts"><button type="button" class="btn" aria-disabled="true">Erneut versuchen<span class="visually-hidden">. Gesperrt. Keine Verbindung: Ändern geht erst wieder mit Verbindung.</span></button></div></div>`,
    },
  ];

  document.getElementById('app').innerHTML = `
    <main class="vgl">
      <header>
        <h1>Knopf im Hinweis · heute und neu</h1>
        <p class="vgl__sub">Gewählt ist der Rand in der Farbe des Hinweises. Im Design-System und in der App steht noch der Stand „Heute“; der Baustein ändert sich erst beim Bauen. Oben in der Leiste zwischen Hell und Dunkel wechseln.</p>
        <p class="vgl__links"><a class="btn" href="../annahme-uebersicht/index.html?state=zugriff${keep}">In der Annahme ansehen</a></p>
      </header>
      ${CASES.map(
        (c, i) => `
        <section class="vgl__case" aria-labelledby="case-${i}">
          <div>
            <h2 id="case-${i}">${c.title}</h2>
            <p class="vgl__sub">${c.sub}</p>
          </div>
          ${VARIANTS.map(
            ([key, label]) => `
            <div class="vgl__row"${key ? ` data-knopf="${key}"` : ''}>
              <h3>${label}</h3>
              <div class="notes">${c.note}</div>
            </div>`,
          ).join('')}
        </section>`,
      ).join('')}
    </main>`;
})();
