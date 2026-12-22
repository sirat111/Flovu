// Betreiber-Zugriff in der Restaurant-App (ADR 0075), Entwurf: Hinweisbalken und Sperrgrund für den Stand, in dem die
// App öffnet, was der Server erlaubt, und nur das Übrige sperrt. An ist er in den Vorführ-Zuständen, deren Schlüssel mit
// „zugriff“ beginnt. Nur vorhandene Bausteine: Notice (`note--info`, Knopf in `.note__acts`), Button mit
// `aria-disabled`, Sperrgrund `.blocked`. Zwei Abweichungen, beide als Entwurf in baustein-entwurf.css: der Rand am
// Knopf im Hinweis und der Sperrgrund in der Farbe des Hinweises statt in der Fehlerfarbe (`blocked--info`).
// Drei Fälle:
// - eine Handlung gesperrt neben offenen: Knopf `aria-disabled`, der Grund steht direkt darüber und eng am Knopf;
// - eine ganze Seite gesperrt: ein Hinweis unter dem Seitentitel, jeder Knopf der Seite `aria-disabled`;
// - ein Feld der Aufnahme gesperrt: bleibt lesbar und antippbar, der Grund steht direkt darunter.
// Der Balken nennt keine Sperre mehr: Er sagt, wessen Betrieb das ist und wie die Änderungen dort erscheinen.
(function () {
  const params = new URLSearchParams(location.search);
  const on = (params.get('state') ?? '').startsWith('zugriff');
  const WHY = 'Im Betreiber-Zugriff gesperrt.';
  const ENDS_AT = '20:30'; // erfunden; im Produkt das späteste Ende in der Zeitzone des Restaurants
  const esc = (s) => window.h.esc(s);

  // Im Entwurf hat der Nebenknopf in Hinweisen einen Rand in der Farbe des Hinweises (baustein-entwurf.css): eine
  // gewählte, noch nicht übernommene Änderung am Baustein Notice. Außerhalb der Entwurfs-Zustände gilt der Baustein,
  // wie er ist.
  if (on) document.documentElement.dataset.knopf = 'rand';

  // `page`: auf Seiten mit schmaler Spalte (Inhaber-Bereich) richtet sich der Balken an der Spalte aus.
  const banner = ({ restaurant = 'Pizzeria Beispiel', page = false } = {}) =>
    on
      ? `<section class="notes access-bar${page ? ' access-bar--page' : ''}" aria-label="Betreiber-Zugriff">
          <div class="note note--info">${window.fluvoIcon('info')}<div><b>Betreiber-Zugriff auf ${esc(restaurant)}.</b> <span>Was du änderst, steht dort als „Betreiber“ im Verlauf.</span> <span>Der Zugriff endet spätestens ${ENDS_AT}.</span> <span>Er endet früher, wenn deine Anmeldung im Betreiber-Bereich abläuft.</span></div><div class="note__acts"><button type="button" class="btn" data-access="end">Zugriff beenden</button></div></div>
        </section>`
      : '';

  // Sperrgrund am Ort und die Eigenschaften des gesperrten Knopfs, der auf ihn verweist. Der Zugriff ist gewollt und
  // kein Fehler, deshalb steht der Grund in der Farbe des Balkens.
  const line = (id) => (on ? `<p class="blocked blocked--info" id="${id}">${WHY}</p>` : '');
  const lock = (id) => (on ? ` aria-disabled="true" aria-describedby="${id}"` : '');
  // Grund und gesperrte Handlung als Paar: Der Grund sitzt sichtbar enger an ihr als an der offenen Handlung daneben.
  const pair = (id, html) => (on ? `<div class="access-lock">${line(id)}${html}</div>` : html);

  // Im Prototyp führt „Zugriff beenden“ zurück in den Betreiber-Bereich.
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('[data-access="end"]')) return;
    location.href = `../betreiber-kunden/index.html${params.get('chrome') === '0' ? '?chrome=0' : ''}`;
  });

  window.fluvoAccess = { on, WHY, banner, line, lock, pair };
})();
