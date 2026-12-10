// Prototyp K10 · Betreiber · Anmelden und leere Hülle (ADR 0071 Punkt 2–4). Interner Bereich für den Betreiber,
// Desktop-Browser zuerst, schmal bedienbar.
// - Ein Formular, ein Schritt: Name, Passwort, Code aus der Authenticator-App. Kein „Passwort vergessen“, keine
//   Registrierung, kein „angemeldet bleiben“: Konten, Passwörter und Codes entstehen nur per Befehl auf dem Server,
//   die Sitzung endet mit dem Browser.
// - Der Server antwortet bei jedem Fehler gleich (401 sign_in_failed): unbekannter Name, falsches Passwort, falscher
//   Code, Sperre, abgeschaltetes Konto. Die Seite zeigt deshalb genau eine Meldung und verrät nicht, was falsch war.
// - 429 (Bremse) ist eine eigene Meldung, ohne Wartezeit: die nennt der Server nicht.
// - Die Prüfung ist absichtlich teuer (scrypt mit hohen Kosten) und dauert spürbar, bis rund 1 s.
// - Eine abgelaufene oder beendete Sitzung (401 auf jede Anfrage) führt hierher, mit Hinweis über dem Formular.
// - Nach der Anmeldung eine leere Hülle: Kopfzeile mit Abmelden, ehrlicher Leerzustand.
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;

  window.fluvoStates = [
    ['leer', 'Leer'],
    ['prueft', 'Wird geprüft'],
    ['fehler', 'Fehlversuch'],
    ['bremse', 'Zu viele Versuche'],
    ['abgelaufen', 'Sitzung abgelaufen'],
    ['angemeldet', 'Nach der Anmeldung'],
  ];

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const BRAND = `<div class="brand">${LOGO}<span class="brand__word">flovu</span></div>`;

  // Nur im Prototyp: dieser Code meldet an, jeder andere schlägt fehl; nach drei Fehlversuchen greift die Bremse.
  const PROTO_CODE = '246810';
  const PROTO_FAILS_BEFORE_THROTTLE = 3;
  const CHECK_MS = 900;
  const CODE_LENGTH = 6;
  const DEMO_LOGIN = 'betrieb';

  const TEXT = {
    failed: ['Anmeldung nicht möglich.', 'Prüfe Name, Passwort und Code.'],
    throttled: ['Zu viele Versuche.', 'Bitte später erneut versuchen.'],
  };

  const params = new URLSearchParams(location.search);
  const preset = params.get('state') || 'leer';

  const ui = {
    view: preset === 'angemeldet' ? 'shell' : 'signin',
    login: ['prueft', 'fehler', 'bremse'].includes(preset) ? DEMO_LOGIN : '',
    busy: preset === 'prueft',
    error: preset === 'fehler' ? 'failed' : preset === 'bremse' ? 'throttled' : null,
    expired: preset === 'abgelaufen',
    fails: 0,
  };

  const root = document.getElementById('app');
  // Dauerhafte Live-Regionen außerhalb von #app: Neu eingefügte Regionen liest ein Vorleser oft nicht vor. Die
  // sichtbare Fehlermeldung trägt deshalb selbst keine Live-Rolle; ihr Text geht über die Region mit role=alert.
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.className = 'visually-hidden';
  const alertLive = document.createElement('div');
  alertLive.setAttribute('role', 'alert');
  alertLive.className = 'visually-hidden';
  // Meldung in eigenem Behälter: Ihr Verschwinden darf das Formular nicht neu zeichnen (getippte Werte blieben weg).
  const toastHost = document.createElement('div');
  root.after(live, alertLive, toastHost);
  const say = (msg) => {
    live.textContent = '';
    requestAnimationFrame(() => (live.textContent = msg));
  };
  const shout = (msg) => {
    alertLive.textContent = '';
    requestAnimationFrame(() => (alertLive.textContent = msg));
  };
  let toastTimer;
  const toast = (msg) => {
    say(msg);
    toastHost.innerHTML = `<div class="toast" aria-hidden="true">${esc(msg)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastHost.innerHTML = ''), 4000);
  };

  // ---------- Anmelden ----------
  const FIELDS = [
    { id: 'op-login', label: 'Anmeldename', type: 'text', ac: 'username', extra: 'autocapitalize="none" spellcheck="false"' },
    { id: 'op-password', label: 'Passwort', type: 'password', ac: 'current-password', extra: '' },
    {
      id: 'op-code',
      label: 'Code',
      type: 'text',
      ac: 'one-time-code',
      extra: `inputmode="numeric" spellcheck="false"`,
      hint: `${CODE_LENGTH} Ziffern aus der Authenticator-App`,
    },
  ];

  const field = ({ id, label, type, ac, extra, hint }) => {
    const describedBy = [`${id}-err`, hint ? `${id}-hint` : '', ui.error ? 'signin-error' : '']
      .filter(Boolean)
      .join(' ');
    const value = id === 'op-login' ? ui.login : '';
    return `
      <div class="field">
        <label class="field__label" for="${id}">${label}</label>
        <input class="field__input" id="${id}" name="${id}" type="${type}" autocomplete="${ac}" ${extra} value="${esc(value)}" aria-describedby="${describedBy}" data-focus-key="${id}"${ui.busy ? ' readonly' : ''} />
        <p class="field__error" id="${id}-err"></p>
        ${hint ? `<p class="field__hint" id="${id}-hint">${hint}</p>` : ''}
      </div>`;
  };

  // Eine Meldung für alle Fehlerfälle; das Symbol und der Satz tragen den Zustand, nicht die Farbe allein.
  const errorNote = () => {
    if (!ui.error) return '';
    const [title, text] = TEXT[ui.error];
    const tone = ui.error === 'throttled' ? 'note--warning' : 'note--error';
    return `<div class="note ${tone} op-error" id="signin-error">${I(ui.error === 'throttled' ? 'clock' : 'error')}<div><b>${title}</b><span>${text}</span></div></div>`;
  };

  const submitButton = () =>
    ui.busy
      ? `<button type="submit" class="btn btn--primary btn--big op-submit" data-focus-key="submit" aria-disabled="true" aria-busy="true">Wird geprüft …</button>`
      : `<button type="submit" class="btn btn--primary btn--big op-submit" data-focus-key="submit">Anmelden</button>`;

  const signin = () => `
    <main class="op-signin">
      <header class="op-signin__head">
        ${BRAND}
        <h1 tabindex="-1" data-focus-key="signinhead">Betreiber-Bereich</h1>
        <p class="op-signin__sub">Nur für den Betrieb von flovu, nicht für Restaurants.</p>
      </header>
      ${
        ui.expired
          ? `<div class="notes"><div class="note note--info" role="status">${I('clock')}<div><b>Bitte neu anmelden.</b><span>Deine Sitzung ist abgelaufen oder wurde beendet.</span></div></div></div>`
          : ''
      }
      <form class="form" novalidate aria-labelledby="signin-title">
        <div class="form__group">
          <h2 class="form__title" id="signin-title">Anmelden</h2>
          ${errorNote()}
          ${FIELDS.map(field).join('')}
          ${submitButton()}
        </div>
      </form>
      <p class="op-proto"><span class="gap" aria-hidden="true">Prototyp: Code ${PROTO_CODE} meldet an, nach ${PROTO_FAILS_BEFORE_THROTTLE} Fehlversuchen kommt die Bremse</span></p>
    </main>`;

  // ---------- Hülle nach der Anmeldung ----------
  const shell = () => `
    <header class="top">
      ${BRAND}
      <h1 class="top__meta" tabindex="-1" data-focus-key="shellhead">Betreiber-Bereich</h1>
      <div class="top__right">
        <button type="button" class="btn" data-act="signout" data-focus-key="signout">Abmelden</button>
      </div>
    </header>
    <main class="op-main">
      <div class="empty">
        ${I('users', 'icon empty__ic')}
        <h2>Hier entsteht die Kundenübersicht.</h2>
        <p>Noch gibt es in diesem Bereich nichts zu tun.</p>
      </div>
    </main>`;

  const paint = (focusKey) => {
    const keep = focusKey ?? document.activeElement?.dataset?.focusKey;
    document.title = ui.view === 'shell' ? 'flovu · Betreiber-Bereich' : 'flovu · Betreiber · Anmelden';
    root.innerHTML = ui.view === 'shell' ? shell() : signin();
    if (keep) root.querySelector(`[data-focus-key="${keep}"]`)?.focus();
  };

  // Fehler, die die Seite selbst erkennt (leeres Feld, Code nicht sechsstellig), stehen am Feld. Sie verraten nichts
  // über das Konto. Gezielt gesetzt statt neu gezeichnet, damit Passwort und Code stehen bleiben.
  const setFieldError = (id, msg) => {
    const input = root.querySelector(`#${id}`);
    const err = root.querySelector(`#${id}-err`);
    if (!input || !err) return;
    err.textContent = msg ?? '';
    if (msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };

  const setBusy = () => {
    for (const input of root.querySelectorAll('.field__input')) input.readOnly = true;
    const btn = root.querySelector('.op-submit');
    btn.setAttribute('aria-disabled', 'true');
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Wird geprüft …';
  };

  const signIn = (form) => {
    if (ui.busy) {
      say('Wird geprüft.');
      return;
    }
    const login = form.elements['op-login'].value.trim();
    const password = form.elements['op-password'].value;
    const code = form.elements['op-code'].value.replace(/\s/g, '');
    const errors = {
      'op-login': login ? null : 'Anmeldename fehlt.',
      'op-password': password ? null : 'Passwort fehlt.',
      'op-code': !code
        ? 'Code fehlt.'
        : !new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)
          ? `Der Code hat ${CODE_LENGTH} Ziffern.`
          : null,
    };
    for (const [id, msg] of Object.entries(errors)) setFieldError(id, msg);
    const first = Object.keys(errors).find((id) => errors[id]);
    if (first) {
      root.querySelector(`#${first}`)?.focus();
      shout(Object.values(errors).filter(Boolean).join(' '));
      return;
    }

    ui.login = login;
    ui.busy = true;
    setBusy();
    say('Wird geprüft.');
    // Im Produkt: POST /api/operator/session. 204 → Hülle, 401 → eine Meldung, 429 → Bremse.
    setTimeout(() => {
      ui.busy = false;
      ui.expired = false;
      if (code === PROTO_CODE && ui.fails < PROTO_FAILS_BEFORE_THROTTLE) {
        ui.view = 'shell';
        ui.error = null;
        ui.fails = 0;
        paint('shellhead');
        say('Angemeldet. Betreiber-Bereich.');
        return;
      }
      ui.fails += 1;
      ui.error = ui.fails > PROTO_FAILS_BEFORE_THROTTLE ? 'throttled' : 'failed';
      // Passwort und Code leeren: Ein Code gilt nur einmal, und der Name bleibt zum Korrigieren stehen.
      paint('op-password');
      shout(TEXT[ui.error].join(' '));
    }, CHECK_MS);
  };

  root.addEventListener('submit', (e) => {
    e.preventDefault();
    signIn(e.target);
  });

  // Ein Feldfehler verschwindet, sobald im Feld getippt wird.
  root.addEventListener('input', (e) => {
    if (e.target.matches?.('.field__input')) setFieldError(e.target.id, null);
  });

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el?.dataset.act !== 'signout') return;
    // Im Produkt: POST /api/operator/session/end, danach die Anmeldung.
    ui.view = 'signin';
    ui.login = '';
    ui.error = null;
    ui.expired = false;
    ui.fails = 0;
    paint('signinhead');
    toast('Abgemeldet.');
  });

  paint();
  if (ui.busy) {
    // Vorführ-Zustand „Wird geprüft“: Felder sehen ausgefüllt aus; die Prüfung endet hier nie.
    root.querySelector('#op-password').value = 'x'.repeat(24);
    root.querySelector('#op-code').value = '000000';
  }
  // Steht der Hinweis schon beim Laden da, liest ein Vorleser ihn nicht vor: einmal ansagen.
  if (ui.expired) setTimeout(() => say('Bitte neu anmelden. Deine Sitzung ist abgelaufen oder wurde beendet.'), 600);
  if (ui.error) setTimeout(() => shout(TEXT[ui.error].join(' ')), 600);
})();
