// Prototyp K10 · Inhaber · Tagesabschluss (AP-046, FA-16 Schritt b, ADR 0033). Handy zuerst.
// Ohne Geld: Der Abschluss je Mitarbeiter ruht; der Tag lässt sich schließen, sobald keine heute fällige
// Bestellung mehr offen ist. Offene Bestellungen beendet der Inhaber hier bewusst (geliefert/abgeholt,
// nicht zugestellt/nie abgeholt mit Grund, storniert mit Grund) — nichts wird automatisch geschlossen.
// Nach dem Abschluss ist der Tag zu: kein Storno mehr aus einem Endzustand (K3). Aus Versehen abgeschlossen: Der
// Inhaber öffnet den laufenden Tag wieder, mit Grund (ADR 0082). Ein vergessener
// Abschluss sperrt nie den Betrieb, wird aber am Folgetag deutlich gezeigt (Runde 63).
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;
  const D = window.fluvoData;

  window.fluvoStates = [
    ['offen', 'Noch offen'],
    ['unvollstaendig', 'Bestellung unvollständig'],
    ['unvollstaendigbeendet', 'Unvollständig, schon beendet'],
    ['beenden', 'Bestellung beenden'],
    ['bereit', 'Bereit'],
    ['bestaetigen', 'Abschließen?'],
    ['abgeschlossen', 'Abgeschlossen'],
    ['oeffnen', 'Wieder öffnen?'],
    ['vortag', 'Vortag offen'],
    ['offline', 'Offline'],
  ];
  const params = new URLSearchParams(location.search);
  const preset = params.get('state') || 'offen';

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  // Abends um 23:40 ist das meiste erledigt; drei Bestellungen hat niemand beendet (Lieferungen ohne
  // „geliefert“, eine Abholung, die nie kam). Prototyp: die Enden der übrigen spielt `ov` nach.
  const LATE = { '0418': 'delivered', '0416': 'handed_over', '0415': 'delivered', '0413': 'handed_over' };
  const READY = { '0412': 'delivered', '0414': 'delivered', '0417': 'ended_unpaid' };
  const ov = {
    acked: ['0418'],
    ended: { ...LATE, ...(['bereit', 'bestaetigen', 'abgeschlossen', 'oeffnen', 'vortag'].includes(preset) ? READY : {}) },
    reasons: ['bereit', 'bestaetigen', 'abgeschlossen', 'oeffnen', 'vortag'].includes(preset) ? { '0417': 'Nicht abgeholt' } : {},
    amended: {},
    minutes: {},
  };

  const ui = {
    online: preset !== 'offline',
    closed: ['abgeschlossen', 'oeffnen'].includes(preset) ? { at: '23:41', by: 'Sven' } : null,
    reopenReason: null,
    yesterdayOpen: preset === 'vortag',
    day: 'today',
    sheet: { bestaetigen: 'confirm', beenden: 'end', oeffnen: 'reopen' }[preset] ?? null,
    end: preset === 'beenden' ? { no: '0414', how: null, reason: null, note: '' } : null,
    toast: null,
  };

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const WAVE = `<svg class="done__wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const gapTag = (t) => `<span class="gap" aria-hidden="true" title="${esc(t)}">Backend fehlt</span>`;
  const MAX_NOTE = 200;

  const view = () => D.getView('normal', ov);
  // Unvollständig gespeichert (ADR 0041, Ergänzung 2026-11-10): als Text in der Zeile, nicht nur als Farbe; beendet
  // wird sie wie jede offene Bestellung. Nur der Inhaber sieht das, die Annahme nicht.
  const incomplete = new Set(preset === 'unvollstaendig' ? ['0414'] : []);
  const dayLabel = () => (ui.day === 'today' ? 'Fr 16.10.' : 'Do 15.10.');
  // Wer beendet hat (wie im Verlauf von „Heute“): erfundene Zuordnung nach der Bestellnummer.
  const personOf = (o) => (Number(o.order_number) % 2 ? 'Jana' : 'Mehmet');

  // Ende einer offenen Bestellung: je Bestellart die passenden Wörter.
  const HOW = (o) => [
    ['done', o.order_type === 'delivery' ? 'Geliefert' : o.order_type === 'pickup' ? 'Abgeholt' : 'Übergeben'],
    ['unpaid', o.order_type === 'delivery' ? 'Nicht zugestellt' : 'Nie abgeholt'],
    ['cancel', 'Storniert'],
  ];
  const reasonsFor = (o, how) =>
    how === 'unpaid'
      ? D.UNPAID_REASONS.filter((r) => r.types.includes(o.order_type))
      : how === 'cancel'
        ? D.CANCEL_REASONS
        : [];

  // ---------- Markup ----------
  const head = () => `
    <header class="top">
      ${window.fluvoBrand(LOGO, 'Inhaber')}
      <p class="top__meta"><b>Pizzeria Beispiel</b> · Inhaber Sven · 23:40</p>
    </header>`;

  const notes = () => {
    const n = [];
    if (!ui.online)
      n.push(
        `<div class="note note--error" role="status">${I('offline')}<div><b>Keine Verbindung</b><span>Angezeigt ist der Stand von 23:38. Abschließen geht erst wieder mit Verbindung.</span></div></div>`,
      );
    // Unvollständig gespeichert und schon beendet: kein Weg mehr, nur Bescheid. Bei gekürzter Liste hieße es „Sie ist
    // noch offen, steht aber nicht in der gekürzten Liste. Erst die anderen beenden, dann erscheint sie.“
    if (preset === 'unvollstaendigbeendet')
      n.push(
        `<div class="note note--info">${I('note')}<div><b>Bestellung 0402 ist unvollständig gespeichert</b><span>Sie ist schon beendet und zählt in den Zahlen des Tages mit.</span></div></div>`,
      );
    if (ui.yesterdayOpen && ui.day === 'today')
      n.push(
        `<div class="note note--warning" role="status">${I('calendar')}<div><b>Do 15.10. ist noch nicht abgeschlossen</b><span>Der Betrieb läuft normal weiter.</span></div><div class="note__acts"><button type="button" class="btn" data-act="yesterday" data-focus-key="yesterday">Do 15.10. ansehen</button></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const stateCard = (open) => {
    if (ui.closed)
      return `
        <section class="state state--closed" aria-labelledby="h-state">
          ${WAVE}
          <h2 id="h-state" tabindex="-1">${dayLabel()} ist abgeschlossen</h2>
          <p>Um ${ui.closed.at} von ${esc(ui.closed.by)}. Neue Bestellungen und Stornos sind für diesen Tag gesperrt.</p>
          ${ui.day === 'today' ? '<button type="button" class="btn btn--big" data-act="reopen" data-focus-key="reopen" aria-haspopup="dialog">Tag wieder öffnen</button>' : ''}
        </section>`;
    const why = !ui.online
      ? 'Abschließen geht erst wieder mit Verbindung.'
      : open.length
        ? `Erst ${open.length === 1 ? 'die offene Bestellung' : `die ${open.length} offenen Bestellungen`} unten beenden.`
        : null;
    return `
      <section class="state${open.length ? '' : ' state--ready'}" aria-labelledby="h-state">
        <h2 id="h-state" tabindex="-1">${open.length ? `${I('alert')}${open.length === 1 ? 'Noch 1 Bestellung offen' : `Noch ${open.length} Bestellungen offen`}` : `${I('check')}Alles beendet`}</h2>
        ${why ? `<p class="blocked" id="close-why">${esc(why)}</p>` : ''}
        <button type="button" class="btn btn--primary btn--big" data-act="close" data-focus-key="close"${why ? ' aria-disabled="true" aria-describedby="close-why"' : ''}>${I('check')}${dayLabel()} abschließen</button>
      </section>`;
  };

  const openList = (open) =>
    open.length && !ui.closed
      ? `
      <section class="panel" aria-labelledby="h-open">
        <h2 id="h-open">Noch offen</h2>
        <ul class="open">${open
          .map(
            (o) => `
          <li>
            <span class="open__no">${o.order_number}</span>
            <span class="open__who"><b>${esc(o.name ?? 'Gast ohne Namen')}</b><span>${o.typeLabel} · ${o.createdLabel} · ${o.totalLabel}${incomplete.has(o.order_number) ? ' · <span class="open__mark">unvollständig gespeichert</span>' : ''}</span></span>
            <button type="button" class="btn btn--primary" data-act="end" data-no="${o.order_number}" data-focus-key="end-${o.order_number}" aria-haspopup="dialog">Beenden<span class="visually-hidden">: Bestellung ${o.order_number}</span></button>
          </li>`,
          )
          .join('')}</ul>
      </section>`
      : '';

  const figures = (all) => {
    const by = (st) => all.filter((o) => o.status === st).length;
    const handed = by('delivered') + by('handed_over');
    const sum = all
      .filter((o) => o.status === 'delivered' || o.status === 'handed_over')
      .reduce((a, o) => a + o.total_cents, 0);
    const people = {};
    for (const o of all.filter((x) => x.status === 'cancelled' || x.status === 'ended_unpaid')) {
      const p = (people[personOf(o)] ??= { cancelled: 0, unpaid: 0 });
      p[o.status === 'cancelled' ? 'cancelled' : 'unpaid'] += 1;
    }
    return `
      <section class="panel" aria-labelledby="h-figures">
        <h2 id="h-figures">Zahlen des Tages ${gapTag('Lese-Route für die Tageszahlen fehlt; countEndReasonsByActor und listUnclosedBusinessDays sind im Kern gebaut, ohne HTTP-Route.')}</h2>
        <dl class="stats">
          <div><dt>Bestellungen</dt><dd>${all.length}</dd></div>
          <div><dt>Geliefert oder abgeholt</dt><dd>${handed}</dd></div>
          <div><dt>Storniert</dt><dd>${by('cancelled')}</dd></div>
          <div><dt>Nicht abgeholt oder zugestellt</dt><dd>${by('ended_unpaid')}</dd></div>
        </dl>
        <p class="panel__hint">${all.filter((o) => o.channel === 'voice').length} über die KI, ${all.filter((o) => o.channel !== 'voice').length} von Hand. Noch offen: ${by('received')}.</p>
        <p class="sumline"><span>Summe laut Bons, geliefert oder abgeholt</span><b>${D.euro(sum)}</b></p>
        <p class="panel__hint">Summe der Bons, nicht das Geld in der Kasse.</p>
      </section>
      <section class="panel" aria-labelledby="h-people">
        <h2 id="h-people">Storno und Nicht abgeholt je Person</h2>
        ${
          Object.keys(people).length
            ? `<table class="byperson">
                <thead><tr><th scope="col">Person</th><th scope="col" class="num">Storniert</th><th scope="col" class="num">Nicht abgeholt oder zugestellt</th></tr></thead>
                <tbody>${Object.entries(people)
                  .map(([n, p]) => `<tr><th scope="row">${esc(n)}</th><td class="num">${p.cancelled}</td><td class="num">${p.unpaid}</td></tr>`)
                  .join('')}</tbody>
              </table>`
            : '<p class="panel__hint">Heute nichts.</p>'
        }
      </section>`;
  };

  const endSheet = (o) => {
    const e = ui.end;
    const reasons = reasonsFor(o, e.how);
    const needReason = e.how && e.how !== 'done';
    const why = !ui.online
      ? 'Offline: erst wieder mit Verbindung.'
      : !e.how
        ? 'Erst wählen, wie es ausgegangen ist.'
        : needReason && !e.reason
          ? 'Erst einen Grund wählen.'
          : null;
    return `
      <button type="button" class="scrim" data-act="sheetclose" tabindex="-1" aria-hidden="true"></button>
      <aside class="sheet sheet--line" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="sheet__head">
          <h2 id="sheet-title">Bestellung ${o.order_number} beenden</h2>
          <button type="button" class="btn sheet__close" data-act="sheetclose" data-focus-key="sheetclose">Zurück</button>
        </div>
        <p class="panel__hint"><b>${esc(o.name ?? 'Gast ohne Namen')}</b> · ${o.typeLabel} · Eingang ${o.createdLabel} · ${o.totalLabel}</p>
        <div class="endsheet">
          <h3 class="form__title" id="end-how">Wie ist sie ausgegangen?</h3>
          <div class="seg" role="group" aria-labelledby="end-how">${HOW(o)
            .map(([k, l]) => `<button type="button" class="btn" data-act="how" data-key="${k}" data-focus-key="how-${k}" aria-pressed="${e.how === k}">${l}</button>`)
            .join('')}</div>
          ${
            needReason
              ? `<h3 class="form__title" id="end-reason">Grund</h3>
                 <div class="chips" role="group" aria-labelledby="end-reason">${reasons
                   .map((r) => `<button type="button" class="btn" data-act="reason" data-key="${r.key}" data-focus-key="reason-${r.key}" aria-pressed="${e.reason === r.key}">${esc(r.label)}</button>`)
                   .join('')}</div>`
              : ''
          }
          ${
            needReason && e.reason === 'sonstiges'
              ? `<div class="field">
                  <label class="field__label" for="end-note">Was ist passiert? <span class="field__opt">· freiwillig</span></label>
                  <textarea class="field__input field__input--area" id="end-note" rows="2" maxlength="${MAX_NOTE}" aria-describedby="end-note-hint end-note-count">${esc(e.note)}</textarea>
                  <p class="field__hint" id="end-note-hint">Bitte keine Namen, Telefonnummern oder Adressen.</p>
                  <p class="field__hint" id="end-note-count">${e.note.length} von ${MAX_NOTE} Zeichen</p>
                </div>`
              : ''
          }
        </div>
        <div class="sheet__actions">
          ${why ? `<p class="blocked" id="end-why">${esc(why)}</p>` : ''}
          <button type="button" class="btn btn--primary btn--big" data-act="endconfirm" data-focus-key="endconfirm"${why ? ' aria-disabled="true" aria-describedby="end-why"' : ''}>Beenden</button>
        </div>
      </aside>`;
  };

  const confirmSheet = () => `
    <button type="button" class="scrim" data-act="sheetclose" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="confirm-text">
      <div class="sheet__head">
        <h2 id="sheet-title">${dayLabel()} abschließen?</h2>
        <button type="button" class="btn sheet__close" data-act="sheetclose" data-focus-key="sheetclose">Zurück</button>
      </div>
      <div id="confirm-text">
        ${ui.day === 'today' ? `<div class="note note--warning">${I('alert')}<div><b>Laut Öffnungszeiten ist noch bis 00:00 geöffnet.</b></div></div>` : ''}
        <p>Danach gilt für diesen Tag:</p>
        <ul class="consequences">
          <li>Erledigte Bestellungen lassen sich nicht mehr stornieren.</li>
          <li>Neue Bestellungen sind für diesen Tag nicht mehr möglich, auch nicht über die KI am Telefon.</li>
          <li>Kulanz läuft außerhalb von flovu.</li>
          <li>${ui.day === 'today' ? 'Aus Versehen? Solange der Geschäftstag läuft, kannst du ihn wieder öffnen.' : 'Ein vergangener Tag lässt sich danach nicht wieder öffnen.'}</li>
        </ul>
      </div>
      <div class="sheet__actions">
        <button type="button" class="btn btn--primary btn--big" data-act="closeconfirm" data-focus-key="closeconfirm">${I('check')}Tag abschließen</button>
      </div>
    </aside>`;

  const REOPEN_REASONS = [
    ['closed_by_mistake', 'Aus Versehen abgeschlossen'],
    ['more_orders', 'Es kommen noch Bestellungen'],
    ['correction', 'Eine Bestellung muss korrigiert werden'],
    ['other', 'Anderer Grund'],
  ];
  const reopenSheet = () => `
    <button type="button" class="scrim" data-act="sheetclose" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="reopen-text">
      <div class="sheet__head">
        <h2 id="sheet-title">${dayLabel()} wieder öffnen?</h2>
        <button type="button" class="btn sheet__close" data-act="sheetclose" data-focus-key="sheetclose">Zurück</button>
      </div>
      <div id="reopen-text">
        <p>Danach gilt für diesen Tag:</p>
        <ul class="consequences">
          <li>Neue Bestellungen sind in euren Öffnungszeiten wieder möglich, auch über die KI am Telefon.</li>
          <li>Erledigte Bestellungen lassen sich wieder stornieren.</li>
          <li>Den Tag schließt du später noch einmal ab.</li>
          <li>Der Abschluss bleibt im Protokoll stehen, das Öffnen kommt mit deinem Namen dazu.</li>
        </ul>
      </div>
      <div class="endsheet">
        <h3 class="form__title" id="reopen-reason">Grund</h3>
        <div class="chips" role="group" aria-labelledby="reopen-reason">${REOPEN_REASONS.map(([k, l]) => `<button type="button" class="btn" data-act="reopenreason" data-key="${k}" data-focus-key="reopen-${k}" aria-pressed="${ui.reopenReason === k}">${l}</button>`).join('')}</div>
      </div>
      <div class="sheet__actions">
        ${ui.reopenReason ? '' : '<p class="blocked" id="reopen-why">Erst einen Grund wählen.</p>'}
        <button type="button" class="btn btn--primary btn--big" data-act="reopenconfirm" data-focus-key="reopenconfirm"${ui.reopenReason ? '' : ' aria-disabled="true" aria-describedby="reopen-why"'}>Tag wieder öffnen</button>
      </div>
    </aside>`;

  const root = document.getElementById('app');
  const live = document.createElement('div');
  live.setAttribute('aria-live', 'polite');
  live.className = 'visually-hidden';
  root.after(live);
  const say = (msg) => {
    live.textContent = '';
    requestAnimationFrame(() => (live.textContent = msg));
  };
  let toastTimer;
  const toast = (msg) => {
    ui.toast = msg;
    say(msg);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      ui.toast = null;
      paint();
    }, 4000);
  };

  const paint = (focusKey) => {
    const keep = focusKey ?? document.activeElement?.dataset?.focusKey;
    const v = view();
    // Gestern (Hinweis „Vortag offen“): alles beendet, nur nicht abgeschlossen.
    const all = [...v.open, ...v.done];
    const open = ui.day === 'today' ? v.open : [];
    const sheetOrder = ui.sheet === 'end' ? v.open.find((o) => o.order_number === ui.end.no) : null;
    root.innerHTML = `
      ${head()}
      <main class="close">
        <div>
          <a class="btn page__back" href="${window.fluvoOwner.link('inhaber-uebersicht')}">${I('chevron')}Übersicht</a>
          <h1>Tagesabschluss ${dayLabel()}</h1>
          <p class="close__sub">${ui.day === 'today' ? 'Geschäftstag seit 17:00 · jetzt 23:40' : 'Vortag · Geschäftstag 17:00 bis Ladenschluss'}</p>
        </div>
        ${notes()}
        ${stateCard(open)}
        ${openList(open)}
        ${figures(all.filter((o) => ui.day === 'today' || o.status !== 'received'))}
        ${ui.day === 'yesterday' ? '<button type="button" class="btn" data-act="today" data-focus-key="today">Zurück zu Fr 16.10.</button>' : ''}
      </main>
      ${window.fluvoOwner.nav('abschluss')}
      ${sheetOrder ? endSheet(sheetOrder) : ui.sheet === 'confirm' ? confirmSheet() : ui.sheet === 'reopen' ? reopenSheet() : ''}
      ${ui.toast ? `<div class="toast" aria-hidden="true">${esc(ui.toast)}</div>` : ''}`;
    const sheet = root.querySelector('.sheet');
    for (const el of root.children) el.inert = Boolean(sheet) && !el.matches('.sheet, .scrim, .toast');
    if (keep) root.querySelector(`[data-focus-key="${keep}"]`)?.focus();
  };

  const openEnd = (no) => {
    ui.sheet = 'end';
    ui.end = { no, how: null, reason: null, note: '' };
    paint('how-done');
  };
  const closeSheet = () => {
    const back = ui.sheet === 'end' ? `end-${ui.end.no}` : ui.sheet === 'reopen' ? 'reopen' : 'close';
    ui.sheet = null;
    ui.reopenReason = null;
    ui.end = null;
    paint(back);
  };

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const { act, key, no } = el.dataset;
    if (act === 'end') openEnd(no);
    else if (act === 'sheetclose') closeSheet();
    else if (act === 'how') {
      ui.end.how = key;
      ui.end.reason = null;
      paint();
      if (key !== 'done') say('Jetzt einen Grund wählen.');
    } else if (act === 'reason') {
      ui.end.reason = key;
      paint();
    } else if (act === 'endconfirm') {
      const blocked = el.getAttribute('aria-disabled') === 'true';
      if (blocked) {
        say(root.querySelector('#end-why')?.textContent ?? '');
        return;
      }
      const v = view();
      const o = v.open.find((x) => x.order_number === ui.end.no);
      const { how, reason } = ui.end;
      ov.ended[o.order_number] =
        how === 'done' ? (o.order_type === 'delivery' ? 'delivered' : 'handed_over') : how === 'unpaid' ? 'ended_unpaid' : 'cancelled';
      if (reason) ov.reasons[o.order_number] = reasonsFor(o, how).find((r) => r.key === reason).label;
      const label = HOW(o).find(([k]) => k === how)[1];
      ui.sheet = null;
      ui.end = null;
      const left = view().open;
      // Eine Ansage, damit beim letzten Beenden das Ergebnis nicht von „Alles beendet“ überschrieben wird.
      toast(
        `Bestellung ${o.order_number} beendet: ${label}${reason ? ` (${ov.reasons[o.order_number]})` : ''}.${left.length ? '' : ' Alles beendet. Der Tag kann abgeschlossen werden.'}`,
      );
      paint(left.length ? `end-${left[0].order_number}` : 'close');
    } else if (act === 'close') {
      if (el.getAttribute('aria-disabled') === 'true') {
        say(root.querySelector('#close-why')?.textContent ?? '');
        return;
      }
      ui.sheet = 'confirm';
      paint('sheetclose');
    } else if (act === 'closeconfirm') {
      ui.sheet = null;
      ui.closed = { at: '23:41', by: 'Sven' };
      if (ui.day === 'yesterday') ui.yesterdayOpen = false;
      paint('h-state');
      root.querySelector('#h-state')?.focus();
      say(`${dayLabel()} ist abgeschlossen.`);
    } else if (act === 'reopen') {
      ui.sheet = 'reopen';
      paint('sheetclose');
    } else if (act === 'reopenreason') {
      ui.reopenReason = key;
      paint();
    } else if (act === 'reopenconfirm') {
      if (!ui.reopenReason) {
        say('Erst einen Grund wählen.');
        return;
      }
      ui.sheet = null;
      ui.reopenReason = null;
      ui.closed = null;
      paint();
      root.querySelector('#h-state')?.focus();
      say(`${dayLabel()} ist wieder geöffnet.`);
    } else if (act === 'yesterday') {
      ui.day = 'yesterday';
      ui.closed = null;
      paint();
      root.querySelector('#h-state')?.focus();
    } else if (act === 'today') {
      ui.day = 'today';
      ui.closed = null;
      paint();
      root.querySelector('#h-state')?.focus();
    }
  });
  // Freitext: nur mitschreiben, nicht neu zeichnen (Cursor und Tastatur bleiben).
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'end-note' || !ui.end) return;
    ui.end.note = e.target.value;
    const n = root.querySelector('#end-note-count');
    if (n) n.textContent = `${e.target.value.length} von ${MAX_NOTE} Zeichen`;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.sheet) closeSheet();
  });

  paint();
  if (ui.sheet === 'end') root.querySelector('[data-focus-key="how-done"]')?.focus();
  if (ui.sheet === 'confirm' || ui.sheet === 'reopen') root.querySelector('[data-focus-key="sheetclose"]')?.focus();
})();
