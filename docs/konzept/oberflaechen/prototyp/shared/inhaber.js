// Gerüst aller Inhaber-Seiten: Kopf, Leiste, Blatt, Felder, Meldungen, Neuzeichnen. Handy zuerst.
// Eine Seite liefert nur `render()` als HTML-String und je `data-act` eine Funktion. Gibt die Funktion
// einen Text zurück, landet der Fokus nach dem Neuzeichnen auf dem Element mit diesem data-focus-key;
// `false` heißt: nicht neu zeichnen.
(function () {
  const I = window.fluvoIcon;
  const esc = (s) => window.h.esc(s);
  const params = new URLSearchParams(location.search);
  const preset = params.get('state');
  const keep = params.get('chrome') === '0' ? '?chrome=0' : '';

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;

  const link = (page) => `../${page}/index.html${keep}`;

  // Die vier meistgenutzten Ansichten plus Person. Lieferzonen, Öffnungszeiten, Mitarbeiter, Protokoll und Kundendaten
  // erreicht man über die Übersicht; mehr als fünf Symbole passen bei 360 px nicht nebeneinander.
  const VIEWS = [
    { key: 'uebersicht', label: 'Übersicht', icon: 'home', page: 'inhaber-uebersicht' },
    { key: 'abschluss', label: 'Tagesabschluss', icon: 'calendar', page: 'inhaber-tagesabschluss' },
    { key: 'karte', label: 'Speisekarte', icon: 'book', page: 'inhaber-speisekarte' },
    { key: 'ki', label: 'KI und Annahmestopp', icon: 'phone', page: 'inhaber-ki' },
  ];

  const nav = (current) => {
    document.body.classList.add('has-nav');
    const views = VIEWS.map(
      (v) =>
        `<a class="btn nav__btn" href="${link(v.page)}" title="${v.label}"${v.key === current ? ' aria-current="page"' : ''}>${I(v.icon)}<span class="visually-hidden">${v.label}</span></a>`,
    ).join('');
    const who = `<a class="btn nav__btn" href="${link('inhaber-profil')}" title="Profil · Sven"${current === 'profil' ? ' aria-current="page"' : ''}>${I('user')}<span class="visually-hidden">Profil von Sven: Thema wählen oder abmelden</span></a>`;
    return `<nav class="nav" aria-label="Ansichten"><div class="seg">${views}${who}</div></nav>`;
  };

  // `back`: Standard zurück zur Übersicht; `{ label, act }` führt per Handlung zurück (z. B. ins Protokoll).
  const head = ({ title, sub = '', back = true }) => `
    <header class="top">
      ${window.fluvoBrand(LOGO, 'Inhaber')}
      <p class="top__meta"><b>Pizzeria Beispiel</b> · Inhaber Sven · Fr 16.10. · 19:42</p>
    </header>
    <div class="page__title">
      ${back && typeof back === 'object' ? `<a class="btn page__back" href="#" data-act="${back.act}" data-focus-key="${back.act}">${I('chevron')}${esc(back.label)}</a>` : back ? `<a class="btn page__back" href="${link('inhaber-uebersicht')}">${I('chevron')}Übersicht</a>` : ''}
      <h1>${esc(title)}</h1>
      ${sub ? `<p class="page__sub">${esc(sub)}</p>` : ''}
    </div>`;

  const gap = (t) => `<span class="gap" aria-hidden="true" title="${esc(t)}">Backend fehlt</span>`;

  const offlineNote = (stand = '19:38') =>
    `<div class="note note--error" role="status">${I('offline')}<div><b>Keine Verbindung</b><span>Angezeigt ist der Stand von ${stand}. Ändern geht erst wieder mit Verbindung.</span></div></div>`;
  const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';

  // Knopf. `why` sperrt ihn sichtbar, er bleibt antippbar und nennt den Grund (nie stumm deaktiviert).
  // `describedBy`: Steht der Grund sichtbar auf der Seite, verweist der gesperrte Knopf dorthin, statt ihn zu wiederholen.
  const btn = ({ label, act, data = {}, key, kind = '', big = false, icon, why, popup = false, srLabel, describedBy }) => {
    const cls = ['btn', kind && `btn--${kind}`, big && 'btn--big'].filter(Boolean).join(' ');
    const attrs = Object.entries(data)
      .map(([k, v]) => `data-${k}="${esc(v)}"`)
      .join(' ');
    const there = why && describedBy;
    return `<button type="button" class="${cls}" data-act="${act}" ${attrs} data-focus-key="${esc(key ?? act)}"${why ? ` aria-disabled="true" data-why="${esc(why)}"` : ''}${there ? ` aria-describedby="${esc(describedBy)}"` : ''}${popup ? ' aria-haspopup="dialog"' : ''}>${icon ? I(icon) : ''}${esc(label)}${srLabel ? `<span class="visually-hidden">: ${esc(srLabel)}</span>` : ''}${why && !there ? `<span class="visually-hidden">. Gesperrt. ${esc(why)}</span>` : ''}</button>`;
  };

  // Auswahl mit Häkchen: „gewählt“ darf nicht nur an Fläche oder Sky-Rahmen hängen.
  const pick = ({ label, act, data = {}, key, on, why }) => {
    const attrs = Object.entries(data)
      .map(([k, v]) => `data-${k}="${esc(v)}"`)
      .join(' ');
    return `<button type="button" class="btn" data-act="${act}" ${attrs} data-focus-key="${esc(key)}" aria-pressed="${Boolean(on)}"${why ? ` aria-disabled="true" data-why="${esc(why)}"` : ''}>${on ? I('check') : ''}${esc(label)}${why ? `<span class="visually-hidden">. Gesperrt. ${esc(why)}</span>` : ''}</button>`;
  };

  // `readonly`: sichtbar und vorlesbar, aber gerade nicht änderbar (etwa während einer Rückfrage).
  const field = ({ id, label, value = '', hint, error, opt, type = 'text', inputmode, bind, area = false, maxlength, describedBy, readonly = false }) => {
    const desc = [hint && `${id}-hint`, error && `${id}-err`, describedBy].filter(Boolean).join(' ');
    const common = `class="field__input${area ? ' field__input--area' : ''}" id="${id}" data-focus-key="${id}" data-bind="${bind ?? id}"${maxlength ? ` maxlength="${maxlength}"` : ''}${desc ? ` aria-describedby="${desc}"` : ''}${error ? ' aria-invalid="true"' : ''}${readonly ? ' readonly aria-readonly="true"' : ''}`;
    return `<div class="field">
      <label class="field__label" for="${id}">${esc(label)}${opt ? ' <span class="field__opt">· freiwillig</span>' : ''}</label>
      ${area ? `<textarea ${common} rows="2">${esc(value)}</textarea>` : `<input ${common} type="${type}"${inputmode ? ` inputmode="${inputmode}"` : ''} value="${esc(value)}" autocomplete="off" />`}
      ${hint ? `<p class="field__hint" id="${id}-hint">${esc(hint)}</p>` : ''}
      ${error ? `<p class="field__error" id="${id}-err">${esc(error)}</p>` : ''}
    </div>`;
  };

  const sheet = ({ title, sub, body, actions = '', line = true, describedBy }) => `
    <button type="button" class="scrim" data-act="sheetclose" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet${line ? ' sheet--line' : ''}" role="dialog" aria-modal="true" aria-labelledby="sheet-title"${describedBy ? ` aria-describedby="${describedBy}"` : ''}>
      <div class="sheet__head">
        <h2 id="sheet-title">${esc(title)}</h2>
        <button type="button" class="btn sheet__close" data-act="sheetclose" data-focus-key="sheetclose">Zurück</button>
      </div>
      ${sub ? `<p class="panel__hint">${sub}</p>` : ''}
      <div class="sheet__body">${body}</div>
      ${actions ? `<div class="sheet__actions">${actions}</div>` : ''}
    </aside>`;

  // Betrag in Cent aus einer Eingabe wie „10,50“; null, wenn es kein Betrag ist. Nur für die Prüfung im
  // Prototyp: Im Produkt prüft und rechnet der Server.
  const cents = (s) => {
    const t = String(s ?? '').trim();
    if (!/^\d{1,4}([.,]\d{1,2})?$/.test(t)) return null;
    return Math.round(Number(t.replace(',', '.')) * 100);
  };
  const euroInput = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));

  // Was die Seiten teilen: Modus der KI und Annahmestopp. Vorführ-Zustände (?state=…) bleiben für sich,
  // damit sie immer gleich aussehen.
  const STORE = 'fluvo-owner';
  const defaults = () => ({ ki: { mode: 'after', seconds: 10 }, kiDefault: 10, stop: null });
  const store = {
    get() {
      if (preset) return defaults();
      try {
        return { ...defaults(), ...JSON.parse(sessionStorage.getItem(STORE) ?? '{}') };
      } catch {
        return defaults();
      }
    },
    set(next) {
      if (preset) return;
      try {
        sessionStorage.setItem(STORE, JSON.stringify(next));
      } catch {
        /* privater Modus */
      }
    },
  };
  const kiLabel = (ki) =>
    ki.mode === 'after' ? `nach ${ki.seconds} Sekunden` : ki.mode === 'now' ? 'sofort, KI nimmt alles' : 'aus, nur das Personal';
  const STOP_LABEL = { delivery: 'Keine Lieferung mehr', all: 'Gar nichts mehr' };

  const mount = ({ ui, render, acts, current, onInput }) => {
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

    const paint = (focusKey) => {
      const keepKey = focusKey ?? document.activeElement?.dataset?.focusKey;
      const y = root.querySelector('.sheet')?.scrollTop ?? 0;
      root.innerHTML = `${render()}${nav(current)}${toastMsg ? `<div class="toast" aria-hidden="true">${esc(toastMsg)}</div>` : ''}`;
      const open = root.querySelector('.sheet');
      if (open) open.scrollTop = y;
      for (const el of root.children) el.inert = Boolean(open) && !el.matches('.sheet, .scrim, .toast');
      if (keepKey) root.querySelector(`[data-focus-key="${keepKey}"]`)?.focus();
    };
    const toast = (msg) => {
      toastMsg = msg;
      say(msg);
      clearTimeout(timer);
      timer = setTimeout(() => {
        toastMsg = null;
        paint();
      }, 4000);
    };
    const closeSheet = () => {
      const back = ui.sheet?.back;
      ui.sheet = null;
      paint(back);
    };

    root.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      if (el.dataset.act === 'sheetclose') return closeSheet();
      if (el.getAttribute('aria-disabled') === 'true') {
        const why = el.dataset.why ?? '';
        toast(why);
        paint();
        return;
      }
      const fn = acts[el.dataset.act];
      if (!fn) return;
      const r = fn(el.dataset, el);
      if (r !== false) paint(typeof r === 'string' ? r : undefined);
    });
    // Eingaben nur mitschreiben, nicht neu zeichnen: Cursor und Bildschirmtastatur bleiben.
    root.addEventListener('input', (e) => {
      if (e.target.dataset.bind) onInput?.(e.target.dataset.bind, e.target.value, e.target);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ui.sheet) closeSheet();
    });

    paint();
    if (ui.sheet) root.querySelector('.sheet__close')?.focus();
    return { paint, toast, say };
  };

  window.fluvoOwner = {
    preset,
    link,
    nav,
    head,
    gap,
    offlineNote,
    OFFLINE_WHY,
    btn,
    pick,
    field,
    sheet,
    cents,
    euroInput,
    store,
    kiLabel,
    STOP_LABEL,
    mount,
  };
})();
