// Prototyp K10 · Annahme · Anmelden (AP-041, FA-19, ADR 0025). Ohne Schicht (ADR 0033): kein Schichtbeginn,
// kein Wechselgeld, kein Abschluss je Mitarbeiter — nur „wer arbeitet gerade am Tablet“.
// - Person antippen, dann PIN über ein eigenes Ziffernfeld (die Bildschirmtastatur würde das halbe Tablet
//   verdecken); Ziffern nie zeigen, nur Punkte. 4 bis 6 Ziffern, Anmelden ab 4.
// - Breit (Tablet quer): Personen links, PIN rechts, ein Bildschirm. Schmal: erst Person, dann PIN.
// - Fehler nur so genau, wie das Backend antwortet: 401 = „PIN stimmt nicht“ (ohne Restversuche, ohne
//   Unterschied zu „Gerät unbekannt“), 423 = gesperrt (ohne Uhrzeit). Sperre nach 5 Fehlern für 5 Min.
// - Genau eine aktive Person je Tablet: wer sich anmeldet, übernimmt es; die vorige wird abgemeldet.
// Was das Backend noch nicht kann, trägt die Marke „Backend fehlt“ (Prototyp-Hülle, nicht Design).
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;

  window.fluvoStates = [
    ['start', 'Start'],
    ['pin', 'PIN wird eingegeben'],
    ['falsch', 'PIN falsch'],
    ['gesperrt', 'Gesperrt'],
    ['wechsel', 'Jemand ist angemeldet'],
    ['abgelaufen', 'Anmeldung abgelaufen'],
    ['leer', 'Niemand angelegt'],
    ['geraet', 'Gerät nicht eingerichtet'],
    ['offline', 'Offline'],
  ];

  // Thema wie in der Übersicht: gewählt in den Einstellungen, im Prototyp über die Explorations-Leiste.
  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  const LOGO = `<svg class="brand__mark" viewBox="52 70 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;

  // Erfundene Beschäftigte (users: name, role, active). Sortiert nach Name — eine andere Reihenfolge
  // („zuletzt angemeldet zuerst“) kennt das Backend nicht. PIN im Prototyp für alle 1357 (FA-19-T1).
  const PEOPLE = [
    { id: 'u1', name: 'Jana', role: 'annahme' },
    { id: 'u2', name: 'Lea', role: 'annahme' },
    { id: 'u3', name: 'Mehmet', role: 'annahme' },
    { id: 'u4', name: 'Sven', role: 'owner' },
    { id: 'u5', name: 'Tom', role: 'annahme' },
  ];
  const PROTO_PIN = '1357';
  const MAX_FAILED = 5; // ADR 0025
  const PIN_MIN = 4;
  const PIN_MAX = 6;

  const storedStaff = () => {
    try {
      const s = JSON.parse(sessionStorage.getItem('fluvo-staff') ?? 'null');
      return s ? { name: s.name, since: s.sinceLabel } : {};
    } catch {
      return {};
    }
  };
  const params = new URLSearchParams(location.search);
  const preset = params.get('state') || 'start';
  const chrome = params.get('chrome') === '0' ? '&chrome=0' : '';
  // Von der Bereichswahl kommend (ADR 0050): Bei „Inhaber“ stehen nur Inhaber-Personen zur Wahl. Das ist Führung,
  // kein Recht; die Rolle prüft der Server. Danach geht es in den Inhaber-Bereich statt in die Annahme.
  const ownerArea = params.get('bereich') === 'inhaber';
  if (ownerArea) document.title = 'fluvo · Inhaber · Anmelden';
  // Der Inhaber-Eintritt ersetzt eine aktive Annahme-Sitzung: Das sagt der Hinweis „… ist angemeldet“ vorab.
  const replaced = ownerArea && preset === 'start' ? storedStaff() : {};

  const ui = {
    people: preset === 'leer' ? [] : ownerArea ? PEOPLE.filter((p) => p.role === 'owner') : PEOPLE,
    device: preset !== 'geraet',
    online: preset !== 'offline',
    expired: preset === 'abgelaufen',
    // Von der Übersicht kommend: die dort angemeldete Person (Prototyp: sessionStorage).
    active:
      preset === 'wechsel'
        ? { name: 'Jana', since: '17:02', ...storedStaff() }
        : replaced.name
          ? replaced
          : null,
    now: preset === 'wechsel' ? '19:42' : '17:02',
    selected: ['pin', 'falsch', 'gesperrt'].includes(preset) ? (ownerArea ? 'u4' : 'u3') : null,
    pin: preset === 'pin' ? '13' : '',
    failed: preset === 'falsch' ? 1 : preset === 'gesperrt' ? MAX_FAILED : 0,
    error: preset === 'falsch' ? 'wrong' : preset === 'gesperrt' ? 'locked' : null,
    toast: null,
  };

  const root = document.getElementById('app');
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.className = 'visually-hidden';
  root.after(live);
  // Fehler laufen über eine zweite, dauerhafte Region (role=alert). Neu eingefügte Live-Regionen liest
  // ein Vorleser oft nicht vor; deshalb tragen die sichtbaren Hinweise selbst keine Live-Rolle.
  const alertLive = document.createElement('div');
  alertLive.setAttribute('role', 'alert');
  alertLive.className = 'visually-hidden';
  live.after(alertLive);
  const shout = (msg) => {
    alertLive.textContent = '';
    requestAnimationFrame(() => (alertLive.textContent = msg));
  };
  let toastTimer;
  const say = (msg, asToast = true) => {
    live.textContent = msg;
    if (!asToast) return;
    ui.toast = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      ui.toast = null;
      paint();
    }, 4000);
  };

  const person = () => ui.people.find((p) => p.id === ui.selected) ?? null;
  // Warum Anmelden gerade nicht geht — als Satz, nie stumm (Regel „nie stumm deaktivieren“).
  const blockedReason = () => {
    if (!ui.online) return 'Keine Verbindung. Anmelden geht erst wieder mit Internet.';
    if (ui.error === 'locked') return 'Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen.';
    if (ui.pin.length < PIN_MIN) return `Der PIN hat mindestens ${PIN_MIN} Ziffern.`;
    return null;
  };
  const keysBlocked = () => !ui.online || ui.error === 'locked';

  const head = () => `
    <header class="top">
      ${window.fluvoBrand(LOGO, ownerArea ? 'Inhaber' : 'Annahme', false)}
      <p class="top__meta"><b>Pizzeria Beispiel</b> · Tresen-Tablet · Fr 16.10. · ${ui.now}</p>
    </header>`;

  const notes = () => {
    const n = [];
    if (!ui.online)
      n.push(
        `<div class="note note--error" role="alert">${I('offline')}<div><b>Keine Verbindung.</b><span>Anmelden geht erst wieder mit Internet. Neue Bestellungen solange auf Papier aufnehmen.</span></div></div>`,
      );
    if (ui.active)
      n.push(
        `<div class="note note--info" role="status">${I('user')}<div><b>${esc(ui.active.name)} ist angemeldet seit ${ui.active.since}.</b><span>Wer sich jetzt anmeldet, übernimmt das Tablet; ${esc(ui.active.name)} wird abgemeldet.<span class="gap" aria-hidden="true">Backend fehlt: wer ist angemeldet</span></span></div><div class="note__acts"><button type="button" class="btn" data-act="signout" data-focus-key="signout">${esc(ui.active.name)} abmelden</button></div></div>`,
      );
    if (ui.expired)
      n.push(
        `<div class="note note--info" role="status">${I('clock')}<div><b>Bitte neu anmelden.</b><span>Eine Anmeldung gilt aus Sicherheitsgründen höchstens 24 Stunden.</span></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const forgotPin = ownerArea
    ? 'PIN vergessen: fluvo schickt dir einen neuen Link.'
    : 'PIN vergessen: Der Inhaber setzt ihn neu.';

  const peoplePanel = () => `
    <section class="panel panel--people" aria-labelledby="h-people">
      <h2 id="h-people" tabindex="-1" data-focus-key="peoplehead">${ownerArea ? 'Inhaber anmelden' : 'Wer arbeitet jetzt?'}<span class="gap" aria-hidden="true">Backend fehlt: Personenliste fürs Gerät</span></h2>
      <ul class="people">${ui.people
        .map((p) => {
          const sel = p.id === ui.selected;
          return `<li><button type="button" class="person" data-act="pick" data-id="${p.id}" data-focus-key="pick-${p.id}" aria-pressed="${sel}">${I('user')}<span class="person__name">${esc(p.name)}${[p.role === 'owner' ? 'Inhaber' : '', ui.active?.name === p.name ? 'angemeldet' : ''].filter(Boolean).map((t) => `<small>${t}</small>`).join('')}</span>${sel ? `${I('check', 'icon person__check')}<span class="visually-hidden">, gewählt</span>` : ''}</button></li>`;
        })
        .join('')}</ul>
      <p class="panel__hint">Den eigenen Namen antippen, dann den PIN eingeben. ${forgotPin}</p>
    </section>`;

  const dots = () => {
    const n = Math.max(PIN_MIN, ui.pin.length);
    return `<div class="dots" aria-hidden="true">${Array.from(
      { length: n },
      (_, i) => `<span class="dot${i < ui.pin.length ? ' dot--on' : ''}" aria-hidden="true"></span>`,
    ).join('')}</div>`;
  };

  const error = () => {
    if (ui.error === 'wrong')
      return `<div class="note note--error pin__error" id="pin-error">${I('error')}<div><b>PIN stimmt nicht.</b><span>Noch einmal eingeben. Nach ${MAX_FAILED} falschen Versuchen ist Anmelden für 5 Minuten gesperrt.</span></div></div>`;
    if (ui.error === 'locked')
      return `<div class="note note--error pin__error" id="pin-reason">${I('alert')}<div><b>Zu viele falsche Versuche.</b><span>Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen. ${forgotPin}</span></div></div>`;
    return '';
  };

  const describedBy = () => {
    const ids = [ui.error === 'wrong' ? 'pin-error' : '', blockedReason() ? 'pin-reason' : ''].filter(Boolean);
    return ids.length ? ` aria-describedby="${ids.join(' ')}"` : '';
  };
  const digitsSaid = () => `${ui.pin.length} ${ui.pin.length === 1 ? 'Ziffer' : 'Ziffern'} eingegeben`;

  const keypad = () => {
    const kb = keysBlocked();
    const dis = kb ? ' aria-disabled="true"' : '';
    const reason = blockedReason();
    const digit = (d) =>
      `<button type="button" class="btn" data-act="digit" data-d="${d}" data-focus-key="d${d}"${dis}>${d}</button>`;
    return `
      <div class="keys" role="group" aria-label="Ziffernfeld">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit).join('')}
        <button type="button" class="btn key--word" data-act="del" data-focus-key="del"${dis}>Löschen</button>
        ${digit(0)}
        <button type="button" class="btn btn--primary key--word" data-act="submit" data-focus-key="submit"${reason ? ' aria-disabled="true"' : ''}${describedBy()}>Anmelden</button>
      </div>
      ${reason && ui.error !== 'locked' ? `<p class="${kb ? 'blocked' : 'panel__hint'}" id="pin-reason">${esc(reason)}</p>` : ''}`;
  };

  const pinPanel = () => {
    const p = person();
    if (!p)
      return `
        <section class="panel panel--pin" aria-label="PIN">
          <div class="pin__wait">${I('user')}<b>Zuerst den eigenen Namen antippen.</b><span>Dann erscheint hier das Ziffernfeld.</span></div>
        </section>`;
    return `
      <section class="panel panel--pin" aria-labelledby="h-pin">
        <div class="pin__head">
          <h2 id="h-pin" tabindex="-1" data-focus-key="pinhead">PIN für ${esc(p.name)}</h2>
          <button type="button" class="btn pin__back" data-act="unpick" data-focus-key="unpick">Andere Person</button>
        </div>
        ${dots()}
        ${error()}
        ${keypad()}
        <p class="panel__hint"><span class="gap" aria-hidden="true">Prototyp: PIN ${PROTO_PIN}</span></p>
      </section>`;
  };

  // Navigationsleiste nur, solange jemand angemeldet ist: ohne Anmeldung führt keine Ansicht weiter.
  const nav = () => {
    if (ui.active && !ownerArea) return window.fluvoNav('person', { name: ui.active.name, sinceLabel: ui.active.since });
    document.body.classList.remove('has-nav');
    return '';
  };

  const render = () => {
    if (!ui.device)
      return `${head()}${notes()}
        <main class="empty"><h1>Dieses Tablet ist nicht als Annahme-Gerät eingerichtet.</h1><p>Ohne eingerichtetes Gerät geht Anmelden nicht, auch nicht mit dem richtigen PIN. Der Inhaber richtet das Tablet unter „Mitarbeiter und Geräte“ ein. Wurde es gesperrt, etwa nach einem Verlust, wird es dort neu eingerichtet.<span class="gap" aria-hidden="true">Backend fehlt: Einrichten durch den Inhaber (heute nur über die fluvo-Betreuung)</span></p></main>`;
    if (!ui.people.length)
      return `${head()}${notes()}
        <main class="empty"><h1>Noch niemand angelegt.</h1><p>Der Inhaber legt unter „Mitarbeiter und Geräte“ jede Person mit Namen und PIN an. Danach steht sie hier zum Antippen.</p></main>`;
    return `${head()}${notes()}
      <main class="signin ${ui.selected ? 'signin--pin' : 'signin--people'}">
        <h1 class="visually-hidden">Anmelden</h1>
        ${peoplePanel()}
        ${pinPanel()}
      </main>
      ${nav()}
      ${ui.toast ? `<div class="toast" aria-hidden="true">${esc(ui.toast)}</div>` : ''}`;
  };

  const paint = (focusKey) => {
    const keep = focusKey ?? document.activeElement?.dataset?.focusKey;
    root.innerHTML = render();
    if (keep) root.querySelector(`[data-focus-key="${keep}"]`)?.focus();
  };

  const signIn = () => {
    const p = person();
    if (!p) return;
    const reason = blockedReason();
    if (reason) {
      say(reason, false);
      return;
    }
    if (ui.pin !== PROTO_PIN) {
      ui.failed += 1;
      ui.pin = '';
      ui.error = ui.failed >= MAX_FAILED ? 'locked' : 'wrong';
      paint();
      shout(
        ui.error === 'locked'
          ? 'Zu viele falsche Versuche. Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen.'
          : 'PIN stimmt nicht. Noch einmal eingeben.',
      );
      return;
    }
    // Erfolg: eine aktive Person je Tablet, die vorige ist damit abgemeldet (ADR 0025 Punkt 5).
    try {
      sessionStorage.setItem(
        'fluvo-staff',
        JSON.stringify({ name: p.name, sinceLabel: ui.now, area: ownerArea ? 'inhaber' : 'annahme' }),
      );
    } catch {
      /* privater Modus: Übersicht zeigt dann die Beispielperson */
    }
    location.href = ownerArea
      ? `../inhaber-uebersicht/index.html${chrome ? '?chrome=0' : ''}`
      : `../annahme-uebersicht/index.html?signedin=1${chrome}`;
  };

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const { act } = el.dataset;
    if (act === 'pick') {
      const again = ui.selected === el.dataset.id;
      ui.selected = el.dataset.id;
      if (!again) {
        ui.pin = '';
        if (ui.error === 'wrong') ui.error = null;
      }
      // Auf dem Tablet quer bleibt der Fokus im Ziffernfeld-Bereich; schmal wechselt die Ansicht.
      paint('pinhead');
      return;
    }
    if (act === 'unpick') {
      const was = ui.selected;
      ui.selected = null;
      ui.pin = '';
      if (ui.error === 'wrong') ui.error = null;
      paint(`pick-${was}`);
      return;
    }
    if (act === 'digit' || act === 'del') {
      if (keysBlocked()) {
        say(blockedReason(), false);
        return;
      }
      if (act === 'digit' && ui.pin.length < PIN_MAX) ui.pin += el.dataset.d;
      if (act === 'del') ui.pin = ui.pin.slice(0, -1);
      if (ui.error === 'wrong') ui.error = null;
      paint();
      say(digitsSaid(), false);
      return;
    }
    if (act === 'submit') {
      signIn();
      return;
    }
    if (act === 'signout') {
      const name = ui.active.name;
      ui.active = null;
      try {
        sessionStorage.removeItem('fluvo-staff');
      } catch {
        /* privater Modus */
      }
      say(`${name} abgemeldet.`);
      const was = ui.people.find((p) => p.name === name);
      paint(ui.selected ? 'pinhead' : was ? `pick-${was.id}` : 'peoplehead');
    }
  });

  // Hardware-Tastatur (oder Bluetooth-Ziffernblock): Ziffern, Rücktaste, Enter wie das Ziffernfeld.
  document.addEventListener('keydown', (e) => {
    if (!person() || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/^[0-9]$/.test(e.key)) root.querySelector(`[data-act="digit"][data-d="${e.key}"]`)?.click();
    else if (e.key === 'Backspace') root.querySelector('[data-act="del"]')?.click();
    else if (e.key === 'Enter' && document.activeElement?.dataset?.act !== 'submit') {
      // Enter auf einem fokussierten Knopf löst dessen eigene Handlung aus; sonst Anmelden.
      if (!document.activeElement?.matches('button')) {
        e.preventDefault();
        signIn();
      }
    } else if (e.key === 'Escape') root.querySelector('[data-act="unpick"]')?.click();
  });

  paint();
})();
