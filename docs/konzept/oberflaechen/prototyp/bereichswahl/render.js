// Prototyp K10 · Bereichswahl (AP-085, ADR 0050). Fester Einstieg jedes Geräts; der Tipp aufs Logo führt immer hierher.
// - Die Wahl gibt keine Rechte: Danach kommen Person und PIN. Bei „Inhaber“ zeigt die Anmeldung nur Inhaber-Personen.
// - Eine aktive Annahme-Sitzung bleibt bestehen: Annahme führt ohne PIN zurück. Wer den Inhaber-Bereich über das Logo
//   verlässt, ist abgemeldet (ADR 0050 Punkt 5).
// - Offene Eingaben der Bestellseite bleiben erhalten; der Hinweis steht nur, wenn es welche gibt.
// - Ohne Verbindung geht kein Anmelden. Nur die Annahme mit noch aktiver Sitzung bleibt erreichbar (ADR 0013: Papier).
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['offen', 'Offene Eingaben'],
    ['angemeldet', 'Jana angemeldet'],
    ['offline', 'Offline'],
    ['offlineangemeldet', 'Offline, Jana angemeldet'],
  ];

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const OFFLINE_WHY = 'Erst wieder mit Internet';

  const readJson = (key) => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  };

  const params = new URLSearchParams(location.search);
  const preset = params.get('state');
  const keep = params.get('chrome') === '0';
  const set = (path, query = '') => {
    const q = [query, keep ? 'chrome=0' : ''].filter(Boolean).join('&');
    return `../${path}/index.html${q ? `?${q}` : ''}`;
  };

  // Kommt jemand aus dem Inhaber-Bereich, endet dessen Sitzung hier (ADR 0050 Punkt 5). Die Meldung einmal, dann weg.
  let message = null;
  if (params.get('von') === 'inhaber') {
    const owner = readJson('fluvo-staff');
    const name = owner?.area === 'inhaber' ? owner.name : 'Sven';
    if (owner?.area === 'inhaber') {
      try {
        sessionStorage.removeItem('fluvo-staff');
      } catch {
        /* privater Modus */
      }
    }
    message = `${name} abgemeldet.`;
  }
  if (params.get('eingerichtet') === '1') message = 'Dein Restaurant ist eingerichtet.';
  if (message) {
    params.delete('von');
    params.delete('eingerichtet');
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
  }

  // Ohne Vorführ-Zustand zählt, was die Sitzung wirklich hat; die Vorführ-Zustände sehen immer gleich aus.
  const stored = readJson('fluvo-staff');
  const session = preset
    ? ['angemeldet', 'offlineangemeldet'].includes(preset)
      ? { name: 'Jana' }
      : null
    : stored && stored.area !== 'inhaber'
      ? stored
      : null;
  const openInputs = preset ? (preset === 'offen' ? 2 : 0) : (readJson('fluvo-drafts')?.drafts?.length ?? 0);
  const online = !preset?.startsWith('offline');

  const root = document.getElementById('app');
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.className = 'visually-hidden';
  root.after(live);
  const say = (msg) => {
    live.textContent = '';
    requestAnimationFrame(() => (live.textContent = msg));
  };
  let toastMsg = null;
  let timer;
  const toast = (msg) => {
    toastMsg = msg;
    say(msg);
    clearTimeout(timer);
    timer = setTimeout(() => {
      toastMsg = null;
      paint();
    }, 4000);
  };

  const tile = ({ href, key, icon, title, sub, why }) => `
    <a class="choice" href="${href}" data-focus-key="${key}"${why ? ` aria-disabled="true" data-why="${esc(why)}"` : ''}>
      <span class="choice__ic">${I(icon)}</span>
      <span class="choice__text"><b>${esc(title)}</b><span>${esc(why ?? sub)}</span></span>
      ${why ? `<span class="visually-hidden">. Gesperrt.</span>` : ''}
    </a>`;

  const annahmeHref = session ? set('annahme-uebersicht', online ? '' : 'state=offline') : set('annahme-anmelden');

  const hint = () => {
    if (!online) return '';
    return `<p class="wahl__hint">${session ? 'Für den Inhaber-Bereich tippst du danach Namen und PIN.' : 'Danach tippst du deinen Namen und deine PIN.'}</p>`;
  };

  const notes = () => {
    const n = [];
    if (!online)
      n.push(
        `<div class="note note--error" role="status">${I('offline')}<div><b>Keine Verbindung.</b><span>Anmelden geht erst wieder mit Internet. Neue Bestellungen solange auf Papier aufnehmen.</span></div></div>`,
      );
    if (openInputs)
      n.push(
        `<div class="note note--info" role="status">${I('note')}<div><b>${openInputs === 1 ? '1 offene Eingabe bleibt erhalten.' : `${openInputs} offene Eingaben bleiben erhalten.`}</b></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const render = () => `
    <main class="wahl">
      <header class="wahl__head">
        <div class="brand">${LOGO}<span class="brand__word">flovu</span></div>
        <p class="wahl__place">Pizzeria Beispiel</p>
        <h1>Wähle deinen Bereich</h1>
      </header>
      ${notes()}
      <nav class="choices choices--2" aria-label="Bereich">
        ${tile({ href: annahmeHref, key: 'annahme', icon: 'list', title: 'Annahme', sub: session ? `${session.name} ist angemeldet` : 'Bestellungen annehmen', why: !online && !session ? OFFLINE_WHY : null })}
        ${tile({ href: set('annahme-anmelden', 'bereich=inhaber'), key: 'inhaber', icon: 'home', title: 'Inhaber', sub: 'Karte, Zeiten, Tagesabschluss', why: online ? null : OFFLINE_WHY })}
      </nav>
      ${hint()}
    </main>
    ${toastMsg ? `<div class="toast" aria-hidden="true">${esc(toastMsg)}</div>` : ''}`;

  const paint = () => {
    const key = document.activeElement?.dataset?.focusKey;
    root.innerHTML = render();
    if (key) root.querySelector(`[data-focus-key="${key}"]`)?.focus();
  };

  // Gesperrte Kachel bleibt antippbar und nennt den Grund (nie stumm deaktiviert).
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[aria-disabled="true"]');
    if (!el) return;
    e.preventDefault();
    toast(`Keine Verbindung. Anmelden geht erst wieder mit Internet.`);
    paint();
  });

  if (message) toast(message);
  paint();
  // Steht die Störung schon beim Laden da, liest ein Vorleser sie nicht vor: einmal über die Live-Region ansagen.
  if (!online) setTimeout(() => say('Keine Verbindung. Anmelden geht erst wieder mit Internet.'), 600);
})();
