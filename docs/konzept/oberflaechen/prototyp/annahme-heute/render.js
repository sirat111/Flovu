// Prototyp K10 · Annahme · Heute (AP-044, Sirat 2026-10-19). Alle Bestellungen des Geschäftstags, auch
// erledigte: Anzahlen als Filter, Suche (Nummer, Name, Straße, Ende der Rufnummer), Bestellart, Liste neueste
// zuerst (Tablet quer als Tabelle), Detailblatt mit Verlauf. Bearbeitet wird in der Übersicht; „Heute“ zeigt.
// Keine Tagessumme für die Annahme (Sirat 2026-10-19): Summen gehören in den Tagesabschluss des Inhabers.
// Das Suchfeld wird nur einmal gezeichnet (Cursor und Bildschirmtastatur bleiben); der Rest neu.
(function () {
  const I = window.fluvoIcon;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['suche', 'Suche „probe“'],
    ['keintreffer', 'Suche ohne Treffer'],
    ['offen', 'Filter offen'],
    ['detail', 'Detail 0410'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
    ['adresseoffen', 'Adresse · offen 0428'],
    ['adressenachgetragen', 'Adresse · nachgetragen 0406'],
    ['adresseunvollstaendig', 'Adresse · beendet 0402'],
    ['adresseluecken', 'Adresse · alle Lücken'],
    ['unvollstaendig', 'Bestellung nicht anzeigbar'],
  ];
  const params = new URLSearchParams(location.search);
  const preset = params.get('state') || 'normal';
  const chrome = params.get('chrome') === '0' ? '?chrome=0' : '';

  try {
    const t = localStorage.getItem('fluvo-theme');
    if (t && t !== 'auto') document.documentElement.dataset.theme = t;
  } catch {
    /* privater Modus */
  }

  // Was in der Übersicht beendet oder geändert wurde (Prototyp: sessionStorage), außer in Vorführ-Zuständen.
  const readJson = (key) => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  };
  const live = !params.get('state');
  const kept = (live && readJson('fluvo-ended')) || {};
  const ov = {
    acked: kept.acked ?? [],
    ended: kept.ended ?? {},
    reasons: kept.reasons ?? {},
    completed: kept.completed ?? {},
    amended: (live && readJson('fluvo-amended')) || {},
    minutes: {},
  };
  const dataState = ['leer', 'offline', 'adresseluecken'].includes(preset) ? preset : 'normal';
  const v = window.fluvoData.getView(dataState, ov);
  const staff = { ...v.staff, ...((live && readJson('fluvo-staff')) || {}) };

  // Stand einer Bestellung als Wort (und Klasse nur zusätzlich).
  const stateOf = (o) => {
    if (o.status === 'received') {
      const sub = o.needsAck
        ? 'KI, noch nicht quittiert'
        : o.overdueMin > 0
          ? `${o.overdueMin} Min über der Zeit`
          : o.dueLabel
            ? `bis ${o.dueLabel}`
            : `seit ${o.ageMin} Min`;
      return { key: 'open', cls: o.needsAck || o.overdueMin > 0 ? 'st--attention' : 'st--open', word: 'Offen', sub };
    }
    if (o.status === 'cancelled')
      return { key: 'cancelled', cls: 'st--cancelled', word: 'Storniert', sub: `${o.endedLabel}${o.reason ? ` · ${o.reason}` : ''}` };
    if (o.status === 'ended_unpaid')
      return {
        key: 'unpaid',
        cls: 'st--unpaid',
        word: o.reason && o.reason !== 'Sonstiges' ? o.reason : 'Beendet ohne Übergabe',
        sub: o.endedLabel,
      };
    return { key: 'done', cls: '', word: o.statusLabel, sub: o.endedLabel };
  };

  const all = [...v.open, ...v.done].sort((a, b) => b.created_at - a.created_at);
  const FILTERS = [
    ['all', 'Alle'],
    ['open', 'Offen'],
    ['done', 'Erledigt'],
    ['cancelled', 'Storniert'],
    ['unpaid', 'Nicht abgeholt oder zugestellt'],
  ];
  const TYPES = [
    ['all', 'Alle'],
    ['delivery', 'Lieferung'],
    ['pickup', 'Abholung'],
    ['takeaway', 'Mitnehmen'],
  ];

  const ui = {
    filter: preset === 'offen' ? 'open' : 'all',
    type: 'all',
    q: preset === 'suche' ? 'probe' : preset === 'keintreffer' ? 'xyz' : '',
    selected:
      {
        detail: '0410',
        adresseoffen: '0428',
        adressenachgetragen: '0406',
        adresseunvollstaendig: '0402',
      }[preset] ?? null,
  };
  // Nur lesen: offen als Aufforderung, beendet neutral. Nachgetragen wird in der Übersicht.
  const addressFlag = (o) =>
    o.addressPending
      ? '<span class="warn-note who__flag">Adresse nachtragen</span>'
      : o.addressGap
        ? '<span class="who__sub">Adresse unvollständig</span>'
        : '';

  // Suche wie besprochen: Nummer, Name, Straße oder die letzten Ziffern der Rufnummer (ab 3 Ziffern).
  const matches = (o, q) => {
    const s = q.trim().toLocaleLowerCase('de-DE');
    if (!s) return true;
    const digits = s.replace(/\D/g, '');
    const phone = (o.phone ?? '').replace(/\D/g, '');
    return (
      o.order_number.includes(s) ||
      (o.name ?? '').toLocaleLowerCase('de-DE').includes(s) ||
      (o.addressFull ?? '').toLocaleLowerCase('de-DE').includes(s) ||
      (digits.length >= 3 && digits === s.replace(/\s/g, '') && phone.endsWith(digits))
    );
  };
  const byType = (o) => ui.type === 'all' || o.order_type === ui.type;
  const shown = () =>
    all.filter((o) => byType(o) && matches(o, ui.q) && (ui.filter === 'all' || stateOf(o).key === ui.filter));
  const countOf = (key) =>
    all.filter((o) => byType(o) && matches(o, ui.q) && (key === 'all' || stateOf(o).key === key)).length;

  const LOGO = `<svg class="brand__mark" viewBox="52 70 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const gapTag = (t) => `<span class="gap" aria-hidden="true" title="${esc(t)}">Backend fehlt</span>`;

  // ---------- Gerüst, einmal gezeichnet ----------
  const root = document.getElementById('app');
  root.innerHTML = `
    <header class="top">
      ${window.fluvoBrand(LOGO, 'Annahme')}
      <p class="top__meta"><b>${esc(v.restaurant)}</b> · ${v.businessDateLabel} · ${v.nowLabel} · Geschäftstag seit 17:00</p>
    </header>
    ${
      v.online
        ? ''
        : `<div class="notes"><div class="note note--error" role="status">${I('offline')}<div><b>Keine Verbindung</b><span>Angezeigt ist der Stand von 19:41. Neue Bestellungen auf Papier aufnehmen.</span></div></div></div>`
    }
    <main class="day" id="day">
      ${
        // Unvollständig gespeichert (ADR 0041, Ergänzung 2026-11-10): ohne Nummer und Daten, nur was zu tun ist. Die
        // Suche nennt einen solchen Treffer als „Zu „…“ gibt es eine Bestellung, die nicht angezeigt werden kann –
        // Inhaber verständigen.“
        preset === 'unvollstaendig'
          ? `<div class="notes"><div class="note note--warning">${I('note')}<div><b>Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.</b></div></div></div>`
          : ''
      }
      <h1 class="day__title">Bestellungen heute ${gapTag('Lese-Route „Bestellungen des Geschäftstags“ mit Suche und Filter fehlt; ebenso der Verlauf aus order_events mit Namen.')}</h1>
      <div class="day__tools">
        <div class="chips" role="group" aria-label="Nach Stand filtern" id="r-filters"></div>
        <div class="day__find">
          <div class="search">
            <label class="field__label" for="q">Suchen · Nummer, Name, Straße oder Ende der Rufnummer</label>
            <div class="search__box">
              ${I('search')}
              <input id="q" class="search__input" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="z. B. 0410, Probestraße oder 074" />
              <button type="button" class="btn search__clear" data-act="clear" hidden>${I('close')}<span class="visually-hidden">Suche leeren</span></button>
            </div>
          </div>
          <div class="seg" role="group" aria-label="Bestellart" id="r-types"></div>
        </div>
      </div>
      <div id="r-list"></div>
    </main>
    <div id="r-sheet"></div>
    <div id="r-nav"></div>`;

  const $ = (id) => document.getElementById(id);
  const input = $('q');
  input.value = ui.q;
  const say = document.createElement('div');
  say.setAttribute('aria-live', 'polite');
  say.className = 'visually-hidden';
  root.after(say);
  let sayTimer;
  const announce = (msg) => {
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => (say.textContent = msg), 400);
  };

  // Eine Formulierung für Such- und Filter-Ansage, mit Einzahl.
  const countWords = (n) => (n === 0 ? 'Keine Bestellung' : n === 1 ? '1 Bestellung' : `${n} Bestellungen`);
  const filtersHtml = () =>
    FILTERS.map(
      ([k, l]) =>
        `<button type="button" class="btn" data-act="filter" data-key="${k}" data-focus-key="f-${k}" aria-pressed="${ui.filter === k}" aria-label="${esc(l)}, ${countWords(countOf(k))}">${esc(l)} <span class="count">${countOf(k)}</span></button>`,
    ).join('');
  const typesHtml = () =>
    TYPES.map(
      ([k, l]) =>
        `<button type="button" class="btn" data-act="type" data-key="${k}" data-focus-key="t-${k}" aria-pressed="${ui.type === k}">${esc(l)}</button>`,
    ).join('');

  const rowHtml = (o) => {
    const st = stateOf(o);
    const who = o.name ?? (o.order_type === 'takeaway' ? 'Gast ohne Namen' : '—');
    return `
      <tr data-no="${o.order_number}" data-selected="${ui.selected === o.order_number}">
        <th scope="row"><button type="button" class="btn day__open" data-act="open" data-no="${o.order_number}" data-focus-key="open-${o.order_number}" aria-haspopup="dialog">${o.order_number}<span class="visually-hidden">: Details</span></button></th>
        <td class="col-time">${o.createdLabel}</td>
        <td class="col-type">${o.typeLabel}${o.channel === 'voice' ? ' · KI' : ''}</td>
        <td>
          <span class="who__name">${esc(who)}${o.amended ? ' · geändert' : ''}</span>
          ${o.addressLabel ? `<span class="who__sub">${esc(o.addressLabel)}</span>` : ''}
          ${addressFlag(o)}
          <span class="who__sub who__sub--small">${o.typeLabel} · ${o.createdLabel}</span>
        </td>
        <td class="st ${st.cls}">${esc(st.word)}<small>${esc(st.sub)}</small></td>
        <td class="num">${o.totalLabel}</td>
      </tr>`;
  };

  const listHtml = () => {
    if (!all.length)
      return '<p class="day__none">Noch keine Bestellung heute. Sobald die erste kommt, steht sie hier, auch nachdem sie geliefert oder abgeholt ist.</p>';
    const list = shown();
    if (!list.length)
      return `<p class="day__none">${
        ui.q.trim()
          ? `Keine Bestellung zu „${esc(ui.q.trim())}“. Nummer, Name, Straße oder die letzten Ziffern der Rufnummer versuchen.`
          : 'Keine Bestellung mit diesem Filter.'
      }</p>`;
    return `
      <table class="daylist">
        <caption>${countWords(list.length)}, neueste zuerst</caption>
        <thead><tr><th scope="col">Nr.</th><th scope="col" class="col-time">Eingang</th><th scope="col" class="col-type">Art</th><th scope="col">Kunde</th><th scope="col">Stand</th><th scope="col" class="num">Summe</th></tr></thead>
        <tbody>${list.map(rowHtml).join('')}</tbody>
      </table>`;
  };

  const sheetHtml = () => {
    const o = all.find((x) => x.order_number === ui.selected);
    if (!o) return '';
    const st = stateOf(o);
    return `
      <button type="button" class="scrim" data-act="close" tabindex="-1" aria-hidden="true"></button>
      <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="sheet__head">
          <h2 id="sheet-title">Bestellung ${o.order_number}</h2>
          <button type="button" class="btn sheet__close" data-act="close" data-focus-key="close">Schließen</button>
        </div>
        <p class="st ${st.cls}">${esc(st.word)}<small>${o.typeLabel}${o.channel === 'voice' ? ' · KI' : ' · von Hand'} · ${esc(st.sub)}</small></p>
        <section aria-labelledby="h-history">
          <h3 class="form__title" id="h-history">Verlauf</h3>
          <ol class="history">${o.history.map((h) => `<li><time>${h.atLabel}</time><span>${esc(h.text)}</span></li>`).join('')}</ol>
        </section>
        <ul class="lines" aria-label="Positionen">
          ${o.items.map((i) => `<li><span>${i.quantity}×</span><span>${esc(i.item_number)} ${esc(i.item_name_snapshot)}${i.variant_name_snapshot ? `, ${esc(i.variant_name_snapshot)}` : ''}${i.optionsLabel ? `<small>${esc(i.optionsLabel)}</small>` : ''}${i.note ? `<small class="itemnote">Notiz: ${esc(i.note)}</small>` : ''}</span><span>${i.lineLabel}</span></li>`).join('')}
        </ul>
        <div class="sum">
          ${o.feeLabel ? `<span>Liefergebühr ${o.zone.name}</span><span>${o.feeLabel}</span>` : ''}
          <span class="total">Summe</span><span class="total">${o.totalLabel}</span>
        </div>
        <div class="who">
          <p>${I('user')}<span>${o.name ? esc(o.name) : 'ohne Namen'}</span></p>
          ${o.phone ? `<p>${I('phone')}<span>${esc(window.fluvoPhone(o.phone))}</span></p>` : ''}
          ${o.addressDetail ? `<p>${I('pin')}<span>${esc(o.addressDetail)}${addressFlag(o)}</span></p>` : ''}
        </div>
        <div class="sheet__actions">
          ${
            o.status === 'received'
              ? `<a class="btn btn--primary btn--big" href="../annahme-uebersicht/index.html?open=${o.order_number}${chrome ? '&chrome=0' : ''}">In der Übersicht bearbeiten</a>`
              : '<p class="sheet__hint">Erledigt. Ändern geht nur bei offenen Bestellungen; stornieren kann jetzt nur noch der Inhaber, bis zum Tagesabschluss.</p>'
          }
        </div>
      </aside>`;
  };

  let lastSheet = null;
  const paint = (focusKey) => {
    const focused = focusKey ?? document.activeElement?.dataset?.focusKey;
    $('r-filters').innerHTML = filtersHtml();
    $('r-types').innerHTML = typesHtml();
    $('r-list').innerHTML = listHtml();
    root.querySelector('.search__clear').hidden = !ui.q;
    const sheet = sheetHtml();
    if (sheet !== lastSheet) $('r-sheet').innerHTML = lastSheet = sheet;
    $('r-nav').innerHTML = window.fluvoNav('today', staff);
    // Hinter dem Blatt wird nicht bedient.
    for (const el of root.children) el.inert = Boolean(sheet) && el.id !== 'r-sheet';
    if (focused && focused !== 'q') root.querySelector(`[data-focus-key="${focused}"]`)?.focus();
  };

  const openSheet = (no) => {
    ui.selected = no;
    paint('close');
  };
  const closeSheet = () => {
    const back = ui.selected;
    ui.selected = null;
    paint(`open-${back}`);
  };

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    // Ganze Zeile antippbar; der Knopf mit der Nummer ist der Weg für Tastatur und Vorleser.
    if (!el) {
      const tr = e.target.closest('tbody tr[data-no]');
      if (tr) openSheet(tr.dataset.no);
      return;
    }
    const { act, key, no } = el.dataset;
    if (act === 'filter' || act === 'type') {
      ui[act === 'filter' ? 'filter' : 'type'] = key;
      paint();
      announce(countWords(shown().length));
    } else if (act === 'open') openSheet(no);
    else if (act === 'close') closeSheet();
    else if (act === 'clear') {
      ui.q = '';
      input.value = '';
      paint();
      input.focus();
      announce('Suche geleert');
    }
  });
  input.addEventListener('input', () => {
    ui.q = input.value;
    paint();
    announce(countWords(shown().length));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.selected) closeSheet();
  });

  paint();
  if (ui.selected) root.querySelector('[data-focus-key="close"]')?.focus();
})();
