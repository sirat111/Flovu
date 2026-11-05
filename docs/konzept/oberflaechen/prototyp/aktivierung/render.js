// Prototyp K10 · Restaurant einrichten (AP-085, ADR 0050). Öffentliche Seite: Mit Link vergibt der Inhaber einmalig
// eine PIN, das Gerät ist danach eingerichtet. Ohne Link nur ein ehrlicher Hinweis, kein E-Mail-Feld (kein Mail-Dienst).
// - Der Link trägt sein Geheimnis nur im Fragment (#t=…); die Seite entfernt es nach dem Lesen aus der Adresse.
// - Die PIN entsteht wie an der Anmeldung über das eigene Ziffernfeld: zweimal eingeben, nie Ziffern zeigen.
// - Ob ein Link gilt, sagt der Server erst beim Einlösen und nur mit einem einzigen Grund (invitation_invalid). Deshalb
//   gibt es vorher keine Prüfung und auch den Restaurantnamen hier nicht: Das Einlösen liefert ihn nicht.
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;

  window.fluvoStates = [
    ['ohne', 'Ohne Link'],
    ['normal', 'Mit Link'],
    ['falsch', 'PINs ungleich'],
    ['ungueltig', 'Link ungültig'],
    ['offline', 'Offline'],
    ['laeuft', 'Läuft'],
  ];

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  const LOGO = `<svg class="brand__mark" viewBox="52 70 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const PIN_MIN = 4;
  const PIN_MAX = 6;
  const OFFLINE_WHY = 'Keine Verbindung. Einrichten geht erst wieder mit Internet.';

  const params = new URLSearchParams(location.search);
  // Fragment lesen und sofort aus der Adresse nehmen; im Prototyp merkt sich nur die Leiste „Mit Link“.
  if (location.hash.startsWith('#t=')) {
    params.set('state', 'normal');
    history.replaceState(null, '', `${location.pathname}?${params}`);
  }
  const preset = params.get('state') || 'ohne';
  const chrome = params.get('chrome') === '0' ? '&chrome=0' : '';

  const ui = {
    step: preset === 'laeuft' ? 2 : 1,
    first: '',
    pin: preset === 'laeuft' ? '1357' : '',
    mismatch: preset === 'falsch',
    online: preset !== 'offline',
    busy: preset === 'laeuft',
    toast: null,
  };

  const root = document.getElementById('app');
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.className = 'visually-hidden';
  root.after(live);
  const alertLive = document.createElement('div');
  alertLive.setAttribute('role', 'alert');
  alertLive.className = 'visually-hidden';
  live.after(alertLive);
  const shout = (msg) => {
    alertLive.textContent = '';
    requestAnimationFrame(() => (alertLive.textContent = msg));
  };
  let toastTimer;
  const toast = (msg) => {
    live.textContent = msg;
    ui.toast = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      ui.toast = null;
      paint();
    }, 4000);
  };

  const keysBlocked = () => (!ui.online ? OFFLINE_WHY : ui.busy ? 'Wird eingerichtet.' : null);
  const goBlocked = () => keysBlocked() ?? (ui.pin.length < PIN_MIN ? `Die PIN hat mindestens ${PIN_MIN} Ziffern.` : null);

  const brand = `<div class="brand">${LOGO}<span class="brand__word">fluvo</span></div>`;

  const dots = () => {
    const n = Math.max(PIN_MIN, ui.pin.length);
    return `<div class="dots" aria-hidden="true">${Array.from(
      { length: n },
      (_, i) => `<span class="dot${i < ui.pin.length ? ' dot--on' : ''}" aria-hidden="true"></span>`,
    ).join('')}</div>`;
  };

  const keypad = () => {
    const dis = keysBlocked() ? ' aria-disabled="true"' : '';
    const go = ui.step === 1 ? ['next', 'Weiter'] : ['submit', 'Einrichten'];
    const digit = (d) =>
      `<button type="button" class="btn" data-act="digit" data-d="${d}" data-focus-key="d${d}"${dis}>${d}</button>`;
    return `
      <div class="keys" role="group" aria-label="Ziffernfeld">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit).join('')}
        <button type="button" class="btn key--word" data-act="del" data-focus-key="del"${dis}>Löschen</button>
        ${digit(0)}
        <button type="button" class="btn btn--primary key--word" data-act="${go[0]}" data-focus-key="go" aria-describedby="pin-rule"${goBlocked() ? ' aria-disabled="true"' : ''}>${go[1]}</button>
      </div>`;
  };

  const form = () => `
    ${!ui.online ? `<div class="notes"><div class="note note--error" role="status">${I('offline')}<div><b>Keine Verbindung.</b><span>Einrichten geht erst wieder mit Internet.</span></div></div></div>` : ''}
    <section class="panel" aria-labelledby="h-pin">
      <div class="pin__head">
        <div>
          <h2 id="h-pin" tabindex="-1" data-focus-key="pinhead">${ui.step === 1 ? 'Wähle deine PIN' : 'PIN noch einmal'}</h2>
          <p class="panel__hint">Schritt ${ui.step} von 2</p>
        </div>
        ${ui.step === 2 && !ui.busy ? `<button type="button" class="btn" data-act="back" data-focus-key="back">Zurück</button>` : ''}
      </div>
      ${dots()}
      ${ui.mismatch ? `<div class="note note--error pin__error">${I('error')}<div><b>Die PINs stimmen nicht überein.</b><span>Gib sie noch einmal ein.</span></div></div>` : ''}
      ${keypad()}
      <p class="panel__hint pin__rule" id="pin-rule"${ui.busy ? ' role="status"' : ''}>${ui.busy ? 'Wird eingerichtet.' : `${PIN_MIN} bis ${PIN_MAX} Ziffern`}</p>
    </section>`;

  const render = () => {
    if (preset === 'ohne')
      return `
        <main class="aktiv">
          <header class="aktiv__head">${brand}</header>
          <div class="empty">
            ${I('note', 'icon empty__ic')}
            <h1>Du brauchst einen Link.</h1>
            <p>fluvo richtet dein Restaurant ein und schickt dir einen einmaligen Link.</p>
          </div>
        </main>`;
    if (preset === 'ungueltig')
      return `
        <main class="aktiv">
          <header class="aktiv__head">${brand}</header>
          <div class="empty">
            ${I('error', 'icon empty__ic')}
            <h1>Dieser Link gilt nicht.</h1>
            <p>Bitte fluvo um einen neuen Link.</p>
          </div>
        </main>`;
    return `
      <main class="aktiv">
        <header class="aktiv__head">${brand}<h1>Dein Restaurant einrichten</h1></header>
        ${form()}
      </main>
      ${ui.toast ? `<div class="toast" aria-hidden="true">${esc(ui.toast)}</div>` : ''}`;
  };

  const paint = (focusKey) => {
    const keep = focusKey ?? document.activeElement?.dataset?.focusKey;
    root.innerHTML = render();
    if (keep) root.querySelector(`[data-focus-key="${keep}"]`)?.focus();
  };

  const digitsSaid = () => `${ui.pin.length} ${ui.pin.length === 1 ? 'Ziffer' : 'Ziffern'} eingegeben`;

  const next = () => {
    const why = goBlocked();
    if (why) return toast(why), paint();
    ui.first = ui.pin;
    ui.pin = '';
    ui.step = 2;
    ui.mismatch = false;
    paint('pinhead');
  };
  const back = () => {
    if (ui.step !== 2 || ui.busy) return;
    ui.step = 1;
    ui.first = '';
    ui.pin = '';
    paint('pinhead');
  };
  const submit = () => {
    const why = goBlocked();
    if (why) return toast(why), paint();
    if (ui.pin !== ui.first) {
      ui.step = 1;
      ui.first = '';
      ui.pin = '';
      ui.mismatch = true;
      paint('pinhead');
      shout('Die PINs stimmen nicht überein. Gib sie noch einmal ein.');
      return;
    }
    ui.busy = true;
    paint('go');
    live.textContent = 'Wird eingerichtet.';
    // Im Produkt: Einlösen, Geräte-Token ablegen, weiter. Eine Sitzung entsteht dabei nicht (ADR 0026 Punkt 4).
    setTimeout(() => {
      location.href = `../bereichswahl/index.html?eingerichtet=1${chrome}`;
    }, 1200);
  };

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const { act } = el.dataset;
    if (act === 'digit' || act === 'del') {
      const why = keysBlocked();
      if (why) return toast(why), paint();
      if (act === 'digit' && ui.pin.length < PIN_MAX) ui.pin += el.dataset.d;
      if (act === 'del') ui.pin = ui.pin.slice(0, -1);
      ui.mismatch = false;
      paint();
      live.textContent = digitsSaid();
      return;
    }
    if (act === 'next') next();
    if (act === 'back') back();
    if (act === 'submit') submit();
  });

  // Hardware-Tastatur wie an der Anmeldung: Ziffern, Rücktaste, Enter, Escape.
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !root.querySelector('.keys')) return;
    if (/^[0-9]$/.test(e.key)) root.querySelector(`[data-act="digit"][data-d="${e.key}"]`)?.click();
    else if (e.key === 'Backspace') root.querySelector('[data-act="del"]')?.click();
    else if (e.key === 'Enter' && !document.activeElement?.matches('button')) {
      e.preventDefault();
      root.querySelector('[data-focus-key="go"]')?.click();
    } else if (e.key === 'Escape') back();
  });

  paint();
})();
