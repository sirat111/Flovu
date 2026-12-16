// Prototyp K10 · Annahme · Heute (AP-044, Sirat 2026-10-19). Alle Bestellungen des Geschäftstags, auch
// erledigte: Anzahlen als Filter, Suche (Nummer, Name, Straße, Ende der Rufnummer), Bestellart, Liste neueste
// zuerst (Tablet quer als Tabelle), Detailblatt mit Verlauf. Bearbeitet wird in der Übersicht; „Heute“ zeigt.
// Einzige Aktion im Blatt: Ausdrucken (FA-06 4d), je Exemplar. Sie ändert nichts an der Bestellung.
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
    ['druckliefer', 'Drucken · Lieferung 0410'],
    ['druckabhol', 'Drucken · Abholung 0411'],
    ['drucklaeuft', 'Drucken · läuft'],
    ['druckok', 'Drucken · gedruckt'],
    ['druckpapier', 'Drucken · Papier leer'],
    ['drucknetz', 'Drucken · Drucker antwortet nicht'],
    ['druckquitt', 'Drucken · nicht quittiert 0418'],
    ['druckstorno', 'Drucken · storniert 0409'],
    ['druckoffline', 'Drucken · offline'],
    ['kombi', 'Kombi · Detail 0415'],
    ['wartet', 'Live · 3 warten, 2 Rückrufe'],
    ['tonaus', 'Live · Ton gesperrt'],
    ['standalt', 'Live · Stand nicht abrufbar'],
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
  const dataState =
    preset === 'druckoffline'
      ? 'offline'
      : ['leer', 'offline', 'adresseluecken'].includes(preset)
        ? preset
        : 'normal';
  // Kombi im Detail (ADR 0065, Nachtrag 2026-11-19): Im Zustand „kombi“ bekommt 0415 nur auf dieser Seite erfundene
  // Positionen mit Kombi-Gruppe, wie das Detail des Servers sie liefert; gleiches Beispiel wie in der Übersicht.
  const euro = window.fluvoData.euro;
  const comboItem = (no, item_number, name, variant, unit, options, on_top_cents) => ({
    position_no: no,
    quantity: 1,
    item_number,
    item_name_snapshot: name,
    variant_name_snapshot: variant,
    unit_price_cents: unit,
    options_snapshot: options.map(([n, c, included]) => ({ name: n, surcharge_cents: c, included })),
    line_total_cents: unit + on_top_cents,
    on_top_cents,
  });
  const withCombo = (view) => ({
    ...view,
    open: view.open.map((o) => {
      if (o.order_number !== '0415') return o;
      const items = [
        comboItem(1, '23', 'Pizza Margherita', 'groß', 755, [['Champignons', 0, true], ['Zwiebeln', 120]], 120),
        { ...comboItem(2, '23a', 'Pizza Salami', 'groß', 827, [['Extra Käse', 150]], 150), note: 'gut durchgebacken' },
        comboItem(3, '53', 'Salat gemischt', null, 324, [], 0),
        comboItem(4, '15', 'Wasser 0,5 l', null, 144, [], 0),
        comboItem(5, '24', 'Pizza Tonno', 'klein', 700, [], 0),
      ].map((i) => ({
        ...i,
        lineLabel: euro(i.line_total_cents),
        optionsLabel: i.options_snapshot.map((x) => `+ ${x.name}${x.included ? ' (inkl.)' : ''}`).join(', '),
      }));
      const total = items.reduce((a, i) => a + i.line_total_cents, 0) + (o.delivery_fee_cents ?? 0);
      return {
        ...o,
        items,
        combo_groups: [{ name: 'Familienabend', combo_price_cents: 2050, position_nos: [1, 2, 3, 4] }],
        total_cents: total,
        totalLabel: euro(total),
      };
    }),
  });
  const v =
    preset === 'kombi'
      ? withCombo(window.fluvoData.getView(dataState, ov))
      : window.fluvoData.getView(dataState, ov);
  // Eine Kombi steht als Block an der Stelle ihrer ersten Position (wie auf dem Bon).
  // „(inkl.)“ liest ein Vorleser als Abkürzung; er hört „inklusive“.
  const inklHtml = (s) =>
    esc(s).replaceAll(' (inkl.)', ' <span aria-hidden="true">(inkl.)</span><span class="visually-hidden">(inklusive)</span>');
  const IN_PRICE = '<span class="visually-hidden">im Kombipreis</span>';
  const dishText = (i) =>
    `${esc(i.item_number)} ${esc(i.item_name_snapshot)}${i.variant_name_snapshot ? `, ${esc(i.variant_name_snapshot)}` : ''}`;
  const plainLine = (i) =>
    `<li><span>${i.quantity}×</span><span>${dishText(i)}${i.optionsLabel ? `<small>${esc(i.optionsLabel)}</small>` : ''}${i.note ? `<small class="itemnote">Notiz: ${esc(i.note)}</small>` : ''}</span><span>${i.lineLabel}</span></li>`;
  const detailLines = (o) => {
    const groups = o.combo_groups ?? [];
    return o.items
      .map((i) => {
        const g = groups.find((x) => x.position_nos.includes(i.position_no));
        if (!g) return plainLine(i);
        if (g.position_nos[0] !== i.position_no) return '';
        const parts = o.items.filter((x) => g.position_nos.includes(x.position_no));
        return `
          <li class="lines__combo">
            <div class="lines__combohead"><b><span class="lines__comboword">Kombi</span> ${esc(g.name)}</b><span>${euro(g.combo_price_cents)}</span></div>
            <ul class="lines lines--parts" aria-label="Teile der Kombi ${esc(g.name)}">${parts
              .map(
                (x) =>
                  `<li><span>1×</span><span>${dishText(x)}${x.optionsLabel ? `<small>${inklHtml(x.optionsLabel)}</small>` : ''}${x.note ? `<small class="itemnote">Notiz: ${esc(x.note)}</small>` : ''}</span><span>${x.on_top_cents ? `+${euro(x.on_top_cents)}` : IN_PRICE}</span></li>`,
              )
              .join('')}</ul>
          </li>`;
      })
      .join('');
  };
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
        druckliefer: '0410',
        druckabhol: '0411',
        drucklaeuft: '0410',
        druckok: '0410',
        druckpapier: '0410',
        drucknetz: '0410',
        druckquitt: '0418',
        druckstorno: '0409',
        druckoffline: '0410',
        kombi: '0415',
      }[preset] ?? null,
    prints: {},
    printLog: {},
  };

  // Ausdrucken (FA-06 4d). Lieferung zwei Exemplare, einzeln wählbar, nie beide auf einmal (FA-06-T9, ADR 0008).
  const copiesOf = (o) =>
    o.order_type === 'delivery'
      ? [
          { key: 'station', label: 'Station', action: 'Station drucken', inHistory: ' Station' },
          {
            key: 'fahrer_kunde',
            label: 'Fahrer/Kunde',
            action: 'Fahrer/Kunde drucken',
            inHistory: ' Fahrer/Kunde',
          },
        ]
      : [{ key: 'single', label: 'Bon', action: 'Bon drucken', inHistory: '' }];
  const PRINT_FAULTS = {
    paper: { cause: 'Papier leer', fix: 'Papier einlegen, dann noch einmal drucken.' },
    noanswer: {
      cause: 'Drucker antwortet nicht',
      fix: 'Strom und Netzkabel prüfen, dann noch einmal drucken.',
    },
  };
  // Geht es gerade nicht, bleibt der Knopf antippbar und nennt den Grund. Eine KI-Bestellung druckt nicht vor
  // dem Quittieren (FA-06), und eine stornierte hat keinen Bon mehr (ADR 0009).
  const printBlocked = (o) => {
    if (!v.online) return 'Keine Verbindung. Drucken geht wieder, sobald die Verbindung zurück ist.';
    if (o.status === 'cancelled')
      return 'Storniert, deshalb kein Bon. Die Küche könnte ihn für eine offene Bestellung halten.';
    if (o.needsAck && !o.printedWithoutAck)
      return 'Noch nicht quittiert. Der Bon druckt von selbst, sobald die Bestellung in der Übersicht quittiert ist.';
    return null;
  };
  // Die Bestätigung des Druckers zählt, nicht das Antippen. Eine Zeile je Auftrag im Verlauf, nie Personendaten.
  const setPrint = (no, copy, state, fault) => {
    const order = all.find((x) => x.order_number === no);
    const c = copiesOf(order).find((x) => x.key === copy);
    const job = (ui.prints[no] ??= {});
    const log = (ui.printLog[no] ??= []);
    const text = {
      pending: `Nachdruck${c.inHistory} angefordert · ${staff.name}`,
      printed: `Nachdruck${c.inHistory} gedruckt · ${staff.name}`,
      failed: `Nachdruck${c.inHistory} nicht gedruckt, ${PRINT_FAULTS[fault]?.cause} · ${staff.name}`,
    }[state];
    if (state === 'pending' || !job[copy]) log.push({ copy, atLabel: v.nowLabel, text });
    else log.findLast((e) => e.copy === copy).text = text;
    job[copy] = { state, fault, atLabel: v.nowLabel };
  };
  const printSeed = {
    drucklaeuft: ['pending'],
    druckok: ['printed'],
    druckpapier: ['failed', 'paper'],
    drucknetz: ['failed', 'noanswer'],
  }[preset];
  if (printSeed) setPrint('0410', 'station', ...printSeed);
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

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;
  const gapTag = (t) => `<span class="gap" aria-hidden="true" title="${esc(t)}">Backend fehlt</span>`;

  // ---------- Gerüst, einmal gezeichnet ----------
  const root = document.getElementById('app');
  root.innerHTML = `
    <header class="top">
      ${window.fluvoBrand(LOGO, 'Annahme')}
      <p class="top__meta"><b>${esc(v.restaurant)}</b> · ${v.businessDateLabel} · ${v.nowLabel} · Geschäftstag seit 17:00</p>
    </header>
    ${window.fluvoLiveNotes(window.fluvoLiveStates[preset] ?? {})}
    ${
      v.online
        ? ''
        : `<div class="notes"><div class="note note--error" role="status">${I('offline')}<div><b>Keine Verbindung</b><span>Angezeigt ist der Stand von 19:41. Neue Bestellungen auf Papier aufnehmen.</span></div></div></div>`
    }
    <div class="notes print-alerts" id="r-print-alerts"></div>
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
  // Druckmeldungen in eigenen Regionen, unabhängig vom Such-Puffer: Stand als Status, Störung als Alarm.
  const liveRegion = (attr, value) => {
    const el = document.createElement('div');
    el.setAttribute(attr, value);
    el.setAttribute('aria-atomic', 'true');
    el.className = 'visually-hidden';
    say.after(el);
    return el;
  };
  const printStatus = liveRegion('role', 'status');
  const alarm = liveRegion('role', 'alert');
  // Erst leeren, dann setzen: Gleicher Text würde sonst nicht erneut angesagt.
  let printTimer;
  const tellPrint = (msg, region = printStatus) => {
    clearTimeout(printTimer);
    printStatus.textContent = '';
    alarm.textContent = '';
    printTimer = setTimeout(() => (region.textContent = msg), 60);
  };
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

  const jobOf = (o, c) => ui.prints[o.order_number]?.[c.key];
  const printLabel = (o, c) =>
    jobOf(o, c)?.state === 'pending' ? `${c.label} wird gedruckt` : c.action;
  const printNotesHtml = (o) =>
    copiesOf(o)
      .map((c) => {
        const job = jobOf(o, c);
        if (job?.state === 'printed')
          return `<div class="note note--info">${I('check')}<div><b>${c.label} gedruckt</b><span>${job.atLabel}, vom Drucker bestätigt.</span></div></div>`;
        if (job?.state === 'failed') {
          const f = PRINT_FAULTS[job.fault];
          return `<div class="note note--error">${I('alert')}<div><b>${c.label} nicht gedruckt</b><span>${f.cause}. ${f.fix}</span></div></div>`;
        }
        return '';
      })
      .join('');
  const historyHtml = (o) =>
    [...o.history, ...(ui.printLog[o.order_number] ?? [])]
      .map((h) => `<li><time>${h.atLabel}</time><span>${esc(h.text)}</span></li>`)
      .join('');
  const printHtml = (o) => {
    const copies = copiesOf(o);
    const blocked = printBlocked(o);
    const buttons = copies.map((c) => {
      const pending = jobOf(o, c)?.state === 'pending';
      const attrs = blocked
        ? ' aria-disabled="true" aria-describedby="print-why"'
        : pending
          ? ' aria-disabled="true" aria-busy="true"'
          : '';
      return `<button type="button" class="btn" data-act="print" data-no="${o.order_number}" data-copy="${c.key}" data-focus-key="print-${c.key}"${attrs}>${I('printer')}<span>${printLabel(o, c)}</span></button>`;
    });
    return `
        <section class="print" aria-labelledby="h-print">
          <h3 class="form__title" id="h-print">Ausdrucken ${gapTag('Druck-Modul fehlt: Druckaufträge, CloudPRNT am Star TSP143IV, Ereignis „Nachdruck“.')}</h3>
          ${blocked ? `<p class="blocked" id="print-why">${esc(blocked)}</p>` : copies.length > 1 ? '<p class="sheet__hint">Nur das getippte Exemplar kommt aus dem Drucker.</p>' : ''}
          <div class="print__copies">${buttons.join('')}</div>
          <div class="print__notes">${printNotesHtml(o)}</div>
        </section>`;
  };
  // Druckstand im offenen Blatt: nur Knopf, Hinweis und Verlauf ändern. Das Blatt bleibt stehen, damit Fokus
  // und Rollposition nicht springen und der Vorleser den Dialog nicht neu ansagt.
  const refreshPrint = (o) => {
    const sheet = $('r-sheet');
    for (const c of copiesOf(o)) {
      const b = sheet.querySelector(`[data-copy="${c.key}"]`);
      b.querySelector('span').textContent = printLabel(o, c);
      const pending = jobOf(o, c)?.state === 'pending';
      for (const attr of ['aria-disabled', 'aria-busy'])
        if (pending) b.setAttribute(attr, 'true');
        else b.removeAttribute(attr);
    }
    sheet.querySelector('.print__notes').innerHTML = printNotesHtml(o);
    sheet.querySelector('.history').innerHTML = historyHtml(o);
    lastSheet = sheetHtml();
  };
  // Eine Störung bleibt sichtbar, auch wenn das Blatt längst zu ist (FA-06 4a).
  const printAlertsHtml = () =>
    all
      .flatMap((o) =>
        copiesOf(o)
          .filter((c) => jobOf(o, c)?.state === 'failed')
          .map((c) => {
            const f = PRINT_FAULTS[jobOf(o, c).fault];
            return `<div class="note note--error">${I('alert')}<div><b>Bestellung ${o.order_number}: ${c.label} nicht gedruckt</b><span>${f.cause}. ${f.fix}</span></div><div class="note__acts"><button type="button" class="btn" data-act="open" data-no="${o.order_number}" data-focus-key="alert-${o.order_number}-${c.key}">Ansehen</button></div></div>`;
          }),
      )
      .join('');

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
        ${printHtml(o)}
        <section aria-labelledby="h-history">
          <h3 class="form__title" id="h-history">Verlauf</h3>
          <ol class="history">${historyHtml(o)}</ol>
        </section>
        <ul class="lines" aria-label="Positionen">
          ${detailLines(o)}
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
    $('r-print-alerts').innerHTML = printAlertsHtml();
    root.querySelector('.search__clear').hidden = !ui.q;
    const sheet = sheetHtml();
    if (sheet !== lastSheet) $('r-sheet').innerHTML = lastSheet = sheet;
    $('r-nav').innerHTML = window.fluvoNav('today', staff, preset === 'wartet' ? 2 : 0);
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
    else if (act === 'print') {
      const o = all.find((x) => x.order_number === no);
      const copy = copiesOf(o).find((c) => c.key === el.dataset.copy);
      const blocked = printBlocked(o);
      if (blocked) return tellPrint(blocked);
      // Doppeltipp: Solange der Auftrag läuft, entsteht kein zweiter.
      if (jobOf(o, copy)?.state === 'pending') return tellPrint(`${copy.label} wird gerade gedruckt`);
      // Prototyp: In den Störungs-Zuständen scheitert der erste Versuch je Exemplar, „noch einmal“ gelingt.
      const fault =
        jobOf(o, copy)?.state === 'failed'
          ? null
          : { druckpapier: 'paper', drucknetz: 'noanswer' }[preset];
      setPrint(no, copy.key, 'pending');
      refreshPrint(o);
      tellPrint(`Bestellung ${no}: ${copy.label} wird gedruckt`);
      // Prototyp: Der Drucker antwortet nach kurzer Zeit. Im Vorführ-Zustand „läuft“ bleibt es dabei.
      if (preset !== 'drucklaeuft')
        setTimeout(() => {
          setPrint(no, copy.key, fault ? 'failed' : 'printed', fault);
          // Blatt inzwischen zu oder eine andere Bestellung offen: Die Liste trägt die Störung.
          if (ui.selected === no) refreshPrint(o);
          paint();
          if (fault) {
            const f = PRINT_FAULTS[fault];
            tellPrint(`Bestellung ${no}: ${copy.label} nicht gedruckt. ${f.cause}. ${f.fix}`, alarm);
          } else tellPrint(`Bestellung ${no}: ${copy.label} gedruckt`);
        }, 1400);
    }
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
