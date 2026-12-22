// Prototyp K10 · Annahme · Übersicht (Default View, Bestellübersicht). Vorlage für alle weiteren Seiten.
// - Jetzt-Leiste oben (fest beim Scrollen): genau die dringendste Bestellung, Restzeit 48 px + Balken
// - Spalten als kompakte Zeilen (64 px): 16 Bestellungen bleiben überschaubar
// - Details im Seitenblatt mit Wellen-Status Eingang → Bon → Übergabe (echte Felder)
// - eigenes dunkles Thema, umschaltbar Auto / Hell / Dunkel
(function () {
  const { esc, typeIcon, runAttrs, selAttrs, newAttrs } = window.h;
  const I = window.fluvoIcon;
  const ACK_SECONDS = 120; // ADR 0010
  // Offene Eingaben von Hand (Bestellseite, sessionStorage): mit einem Tipp zurück (UX-Analyse 2026-10-18).
  const openDrafts = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('fluvo-drafts') ?? 'null')?.drafts?.length ?? 0;
    } catch {
      return 0;
    }
  })();
  const resumeHref = `../annahme-bestellung/index.html?resume=1${new URLSearchParams(location.search).get('chrome') === '0' ? '&chrome=0' : ''}`;
  const NOTE_ICON = {
    printed_unacked: 'printer',
    offline: 'offline',
    rejected: 'error',
    reconnected: 'check',
    reprint: 'printer',
    vortag: 'calendar',
  };
  const NOTE_TONE = { error: 'note--error', warning: 'note--warning', info: 'note--info' };
  const gapTag = (t) => `<span class="gap" aria-hidden="true" title="${esc(t)}">Backend fehlt</span>`;
  // Hinweis mit optionaler Anleitung (Schritte) und Handlung (Offline, wieder verbunden; AP-045).
  const noteHtml = (a) => `
    <div class="note ${NOTE_TONE[a.tone] ?? 'note--warning'}" role="${a.tone === 'error' ? 'alert' : 'status'}">${I(NOTE_ICON[a.kind])}<div><b>${esc(a.title)}</b><span>${esc(a.text)}${a.gap ? ` ${gapTag(a.gap)}` : ''}</span>${a.steps ? `<ol class="offline__steps">${a.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}</div>${a.action ? `<div class="note__acts"><button type="button" class="btn" data-act="${a.action.act}" data-focus-key="${a.action.act}">${esc(a.action.label)}</button></div>` : ''}</div>`;

  // Thema: Automatik folgt dem Gerät; gewählt wird es in den Einstellungen, nicht im Kopf jeder Seite
  // (Sirat 2026-10-18). Im Prototyp schaltet die Explorations-Leiste; die Wahl merkt sich der Browser.
  const THEME_KEY = 'fluvo-theme';
  const readTheme = () => {
    try {
      return localStorage.getItem(THEME_KEY) || 'auto';
    } catch {
      return 'auto';
    }
  };
  // Überblendungen beim Themenwechsel kurz abschalten: sonst bleiben Knopf-Hintergründe im alten Thema
  // hängen, während die Schrift schon umgeschaltet ist (hell auf hell, im Audit gefunden).
  const applyTheme = (t) => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    if (t === 'auto') delete root.dataset.theme;
    else root.dataset.theme = t;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => root.classList.remove('theme-switching')),
    );
  };
  applyTheme(readTheme());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') document.querySelector('.sheet__close')?.click();
  });

  const LOGO = `<svg class="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;

  // Kombi im Detail und im Notbetrieb (ADR 0065, Nachtrag 2026-11-19): Vorführ-Zustände „kombi“ und
  // „kombinotbetrieb“. Die Daten bleiben in shared/data.js; nur auf dieser Seite bekommt Bestellung 0415 erfundene
  // Positionen mit einer Kombi-Gruppe, wie das Detail des Servers sie liefert: Gruppe mit eingefrorenem Namen und
  // Kombipreis, je Teil `on_top_cents` (was obendrauf kommt), inklusive Beläge mit Kennzeichen. Gleiches Beispiel wie
  // „Ändern · Kombi übernommen“ in annahme-bestellung.
  const STATE = new URLSearchParams(location.search).get('state');
  const COMBO_STATE = { kombi: 'normal', kombinotbetrieb: 'offline' }[STATE] ?? null;
  const NOTBETRIEB = STATE === 'kombinotbetrieb';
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
  const withCombo = (v) => {
    const open = v.open.map((o) => {
      if (o.order_number !== '0415') return o;
      // Anteile am Kombipreis 20,50 € nach Kartenpreisen verteilt (10,50 · 11,50 · 4,50 · 2,00 €).
      const items = [
        comboItem(1, '23', 'Pizza Margherita', 'groß', 755, [['Champignons', 0, true], ['Zwiebeln', 120]], 120),
        { ...comboItem(2, '23a', 'Pizza Salami', 'groß', 827, [['Extra Käse', 150]], 150), note: 'gut durchgebacken' },
        comboItem(3, '53', 'Salat gemischt', null, 324, [], 0),
        comboItem(4, '15', 'Wasser 0,5 l', null, 144, [], 0),
        {
          ...comboItem(5, '24', 'Pizza Tonno', 'klein', 700, [], 0),
          offer: { name: 'Pizzatag', list_price_cents: 900 },
        },
      ].map((i) => ({
        ...i,
        lineLabel: euro(i.line_total_cents),
        optionsLabel: i.options_snapshot.map((x) => `+ ${x.name}${x.included ? ' (inkl.)' : ''}`).join(', '),
        offerLabel: i.offer ? `Angebot ${i.offer.name} · je ${euro(i.unit_price_cents)} statt ${euro(i.offer.list_price_cents)}` : '',
      }));
      const subtotal = items.reduce((a, i) => a + i.line_total_cents, 0);
      const total = subtotal + (o.delivery_fee_cents ?? 0);
      return {
        ...o,
        items,
        combo_groups: [{ group_no: 1, name: 'Familienabend', combo_price_cents: 2050, position_nos: [1, 2, 3, 4] }],
        itemCount: items.length,
        subtotal_cents: subtotal,
        total_cents: total,
        totalLabel: euro(total),
      };
    });
    return { ...v, open };
  };
  if (COMBO_STATE) {
    const base = window.fluvoData.getView;
    window.fluvoData.getView = (_state, ov) => withCombo(base(COMBO_STATE, ov));
  }
  // Rückruf-Zettel (ADR 0074): eigene Vorführ-Zustände auf den normalen Daten; Aufbau in rueckruf.js.
  const calls = window.fluvoCallbacks;
  if (calls.base) {
    const base = window.fluvoData.getView;
    window.fluvoData.getView = (_state, ov) => base(calls.base, ov);
  }
  // Positionen im Detail: eine Kombi steht als Block an der Stelle ihrer ersten Position (wie auf dem Bon), mit
  // Kombipreis; ihre Teile darunter mit dem, was obendrauf kommt. Im Notbetrieb ohne Beträge (ADR 0051).
  // „(inkl.)“ liest ein Vorleser als Abkürzung; er hört „inklusive“.
  const inklHtml = (s) =>
    esc(s).replaceAll(' (inkl.)', ' <span aria-hidden="true">(inkl.)</span><span class="visually-hidden">(inklusive)</span>');
  const IN_PRICE = '<span class="visually-hidden">im Kombipreis</span>';
  const dishText = (i) =>
    `${esc(i.item_number)} ${esc(i.item_name_snapshot)}${i.variant_name_snapshot ? `, ${esc(i.variant_name_snapshot)}` : ''}`;
  const itemsWithCombos = (o, plain, group) => {
    const groups = o.combo_groups ?? [];
    return o.items
      .map((i) => {
        const g = groups.find((x) => x.position_nos.includes(i.position_no));
        if (!g) return plain(i);
        if (g.position_nos[0] !== i.position_no) return '';
        return group(g, o.items.filter((x) => g.position_nos.includes(x.position_no)));
      })
      .join('');
  };
  const detailLines = (o) =>
    itemsWithCombos(
      o,
      (i) =>
        `<li><span>${i.quantity}×</span><span>${dishText(i)}${i.offerLabel ? `<small>${esc(i.offerLabel)}</small>` : ''}${i.optionsLabel ? `<small>${esc(i.optionsLabel)}</small>` : ''}${i.note ? `<small class="itemnote">Notiz: ${esc(i.note)}</small>` : ''}</span><span>${i.lineLabel}</span></li>`,
      (g, parts) => `
        <li class="lines__combo">
          <div class="lines__combohead"><b><span class="lines__comboword">Kombi</span> ${esc(g.name)}</b><span>${euro(g.combo_price_cents)}</span></div>
          <ul class="lines lines--parts" aria-label="Teile der Kombi ${esc(g.name)}">${parts
            .map(
              (i) =>
                `<li><span>1×</span><span>${dishText(i)}${i.optionsLabel ? `<small>${inklHtml(i.optionsLabel)}</small>` : ''}${i.note ? `<small class="itemnote">Notiz: ${esc(i.note)}</small>` : ''}</span><span>${i.on_top_cents ? `+${euro(i.on_top_cents)}` : IN_PRICE}</span></li>`,
            )
            .join('')}</ul>
        </li>`,
    );
  // Notbetrieb: Gerichte unter der Zeile, nur zum Lesen, wie der Offline-Stand der App (Kombi nur mit Namen).
  const dishExtras = (i) =>
    i.options_snapshot.map((x) => `${x.name}${x.included ? ' (inkl.)' : ''}`).join(', ');
  const standDishes = (o) => `
    <div class="row__dishes">
      <ul aria-label="Gerichte">${itemsWithCombos(
        o,
        (i) =>
          `<li><span>${i.quantity}×</span><span>${dishText(i)}${i.offer ? `<small>Angebot ${esc(i.offer.name)}</small>` : ''}${dishExtras(i) ? `<small>${inklHtml(dishExtras(i))}</small>` : ''}${i.note ? `<small class="itemnote">Notiz: ${esc(i.note)}</small>` : ''}</span></li>`,
        (g, parts) =>
          `<li class="dishes__combo"><b><span class="lines__comboword">Kombi</span> ${esc(g.name)}</b><ul aria-label="Teile der Kombi ${esc(g.name)}">${parts
            .map(
              (i) =>
                `<li><span>1×</span><span>${dishText(i)}${dishExtras(i) ? `<small>${inklHtml(dishExtras(i))}</small>` : ''}${i.note ? `<small class="itemnote">Notiz: ${esc(i.note)}</small>` : ''}</span></li>`,
            )
            .join('')}</ul></li>`,
      )}</ul>
    </div>`;

  // Dringlichkeit: unquittiert, über der Zeit, dann eine Vorbestellung im Fenster vor der Wunschzeit.
  const pickNow = (open) =>
    open.find((o) => o.needsAck) ||
    open.find((o) => o.overdueMin > 0) ||
    open.find((o) => o.highlight) ||
    null;
  const dueSoon = (o) => (o.soonMin > 0 ? `in ${o.soonMin} Min fällig` : 'jetzt fällig');

  const nowBar = (v, ack, ui) => {
    if (!v.open.length) return '';
    const o = pickNow(v.open);
    if (!o)
      return `<section class="now now--calm" aria-label="Jetzt">${`<svg class="wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal-dark)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`}<p class="now__calm">Alles im Fluss. Nichts ist überfällig, nichts wartet aufs Quittieren.</p></section>`;
    const isAck = o.needsAck;
    const more =
      isAck && ack.length > 1
        ? `<p class="now__more">+ ${ack.length - 1} weitere zu quittieren, siehe Spalte „Quittieren“.</p>`
        : '';
    const soonElse = v.open.filter((x) => x.highlight && x !== o);
    const moreSoon = soonElse.length
      ? `<p class="now__more">+ ${soonElse.length === 1 ? `Vorbestellung ${soonElse[0].order_number}` : `${soonElse.length} Vorbestellungen`} bald fällig, siehe „Heute fällig“.</p>`
      : '';
    // Groß steht die zugesagte Uhrzeit; ein Tipp öffnet die Zeitwahl (Zeit-Knöpfe im Raster, wie die
    // Lieferzeit in der Bestellung von Hand). Daneben nur Zustand, Nummer, Art und Adresse — kein Preis,
    // kein Name, keine Sätze zur Zeit (Sirat 2026-10-18). Die Restzeit bis zum Selbstdruck (ADR 0010)
    // zeigen Balken, Spalte „Quittieren“ und der Vorlesetext.
    const what = o.order_type === 'delivery' ? 'Lieferzeit' : 'Abholzeit';
    const isPre = !isAck && !(o.overdueMin > 0);
    const label = isAck
      ? o.printedWithoutAck
        ? `${I('printer')} Unquittiert gedruckt`
        : `${I('ai')} Neue KI-Bestellung<span class="visually-hidden">, Bon druckt von selbst in ${o.ackLeftLabel}</span>`
      : isPre
        ? `${I('calendar')} Vorbestellung · ${dueSoon(o)}`
        : `${I('alert')} ${o.overdueMin} Min über der Zeit`;
    const open = ui.timePick === o.order_number;
    const until = '<span class="now__until">bis</span>';
    // Vorbestellung: Die Zeit ist die Wunschzeit, deshalb keine Zeitwahl (FA-05-T19).
    const timePick = o.is_preorder
      ? `<div class="now__time now__fixed">${until}${o.promisedLabel}</div>`
      : `
        <div class="now__time now__pick">
          <button type="button" class="now__clock" data-act="timepick" data-no="${o.order_number}" data-focus-key="now-time" aria-expanded="${open}" aria-controls="timepick"><span>${until}${o.promisedLabel}</span>${I('chevron', 'icon now__chev')}<span class="visually-hidden">, ${what} ändern</span></button>
          ${
            open
              ? `<div class="timepick" id="timepick" role="group" aria-labelledby="timepick-title">
                  <p class="timepick__title" id="timepick-title">${what} für ${o.order_number} · Eingang ${o.createdLabel}</p>
                  <div class="timepick__grid">${o.timeOptions
                    .map(
                      (t) =>
                        `<button type="button" class="btn timepick__opt" data-act="timeset" data-no="${o.order_number}" data-min="${t.min}" data-focus-key="timeset-${t.min}" aria-pressed="${t.min === o.promisedMin}"><b>${t.label}</b><span>${t.min === o.promisedMin ? 'jetzt · ' : ''}${t.minLabel}</span></button>`,
                    )
                    .join('')}</div>
                </div>`
              : ''
          }
        </div>`;
    const pct =
      isAck && !o.printedWithoutAck ? Math.round((o.ackSecondsLeft / ACK_SECONDS) * 100) : null;
    return `
      <section class="now ${isAck ? 'now--ack' : isPre ? 'now--pre' : 'now--late'}" aria-label="Jetzt">
        ${timePick}
        <div class="now__what">
          <p class="now__label">${label}</p>
          <b>${o.order_number} · ${o.typeLabel}${o.addressLabel ? ` · ${esc(o.addressLabel)}` : ''}</b>
        </div>
        <div class="now__actions">
          <button type="button" class="btn btn--big ${isAck ? 'btn--attention' : 'btn--primary'}" ${runAttrs(o, o.next.key)}>${isAck ? I('check') : ''}${esc(o.next.label)}</button>
          <button type="button" class="btn" ${selAttrs(o, false)}>Ansehen</button>
        </div>
        ${pct !== null ? `<span class="now__bar" aria-hidden="true"><span style="width:${pct}%"></span></span>` : ''}
        ${more}
        ${moreSoon}
      </section>`;
  };

  const sub = (o, lane) => {
    const bits = [];
    if (o.needsAck)
      bits.push(
        `<span class="is-ack">${o.printedWithoutAck ? 'unquittiert gedruckt' : `KI · noch ${o.ackLeftLabel}`}</span>`,
      );
    if (o.highlight) bits.push(`<span class="is-soon">${I('clock')}${dueSoon(o)}</span>`);
    if (o.overdueMin > 0)
      bits.push(`<span class="is-late">${o.overdueMin} Min über der Zeit</span>`);
    else if (o.dueLabel && !o.needsAck)
      bits.push(`${o.isLater ? `${o.dueDayLabel} · ` : ''}bis ${o.dueLabel}`);
    if (o.is_preorder) bits.push('<span class="is-info">Vorbestellung</span>');
    if (o.amended) bits.push('<span class="is-info">geändert</span>');
    if (o.reprint) bits.push('<span class="is-info">Bon kommt nach</span>');
    if (o.addressPending) bits.push('<span class="warn-note">Adresse nachtragen</span>');
    if (lane === 'counter' || lane === 'pre') bits.unshift(o.typeLabel);
    if (!o.dueLabel && !o.is_preorder && !o.needsAck) bits.push(`seit ${o.ageMin} Min`);
    return bits.join(' · ');
  };

  const row = (o, lane, sel) => `
    <li class="row${o.needsAck ? ' row--ack' : ''}${o.overdueMin > 0 ? ' row--late' : ''}${o.highlight ? ' row--soon' : ''}${NOTBETRIEB ? ' row--stand' : ''}" data-selected="${sel}">
      <button type="button" class="row__open" ${selAttrs(o, sel)}><span class="visually-hidden">Details zu Bestellung ${o.order_number}</span></button>
      <span class="row__no">${o.order_number}</span>
      <span class="row__who">${o.name ? esc(o.name) : 'Gast ohne Namen'}${o.addressLabel ? `<span class="row__addr">${esc(o.addressLabel)}</span>` : ''}</span>
      <span class="row__sum">${o.totalLabel}</span>
      <span class="row__sub">${sub(o, lane)}</span>
      <span class="row__act">${
        o.isLater
          ? `<button type="button" class="btn" ${selAttrs(o, sel)}>Ansehen<span class="visually-hidden"> ${o.order_number}</span></button>`
          : `<button type="button" class="btn ${o.needsAck ? 'btn--attention' : 'btn--primary'}" ${runAttrs(o, o.next.key)}>${esc(o.needsAck ? 'Quittieren' : o.next.label)}</button>`
      }</span>
      ${NOTBETRIEB ? standDishes(o) : ''}
    </li>`;

  const lane = (key, cls, title, icon, list, ui, emptyText) => `
    <section class="lane ${cls}" aria-labelledby="h-${cls}">
      <div class="lane__head">${I(icon)}<h2 id="h-${cls}">${title}</h2><span class="lane__count" aria-label="${list.length} Bestellungen">${list.length}</span></div>
      ${list.length ? `<ul class="rows">${list.map((o) => row(o, key, ui.picked && ui.selected === o.order_number)).join('')}</ul>` : `<p class="lane__empty">${emptyText}</p>`}
    </section>`;

  // Vorbestellungen (FA-05 1c, T19, T20): eigene Liste, weil ihre nächste Handlung erst zur Wunschzeit kommt.
  // Über die volle Breite unter den drei Spalten, innen getrennt nach „Heute fällig“ und „Später“.
  const prePart = (id, title, list, ui, emptyText) => `
    <div class="pre__part">
      <h3 class="pre__title" id="${id}">${title}<span class="lane__count" aria-label="${list.length} Bestellungen">${list.length}</span></h3>
      ${list.length ? `<ul class="rows" aria-labelledby="${id}">${list.map((o) => row(o, 'pre', ui.picked && ui.selected === o.order_number)).join('')}</ul>` : `<p class="lane__empty">${emptyText}</p>`}
    </div>`;
  const preLane = (today, later, ui) =>
    today.length || later.length
      ? `
    <section class="lane lane--pre" aria-labelledby="h-pre">
      <div class="lane__head">${I('calendar')}<h2 id="h-pre">Vorbestellungen</h2><span class="lane__count" aria-label="${today.length + later.length} Bestellungen">${today.length + later.length}</span></div>
      <div class="pre">
        ${prePart('h-pre-today', 'Heute fällig', today, ui, 'Heute ist keine fällig.')}
        ${prePart('h-pre-later', 'Später', later, ui, 'Für später liegt nichts vor.')}
      </div>
    </section>`
      : '';

  // Wellen-Status mit Beschriftung: 1 eingegangen, 2 quittiert/Bon, 3 übergeben/geliefert.
  const stages = (o) => {
    const second = o.needsAck ? (o.printedWithoutAck ? 'is-warn' : '') : 'is-done';
    const third = o.order_type === 'delivery' ? 'Geliefert' : 'Übergeben';
    return `
      <ol class="stages" aria-label="Stand der Bestellung">
        <svg viewBox="0 0 300 32" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="stage-wave" d="M50 16 Q100 0 150 16 T250 16"/><circle class="stage-node is-done" cx="50" cy="16" r="8"/><circle class="stage-node ${second}" cx="150" cy="16" r="8"/><circle class="stage-node" cx="250" cy="16" r="8"/></svg>
        <li><b>Eingegangen</b>${o.createdLabel} · ${o.channelLabel}</li>
        <li><b>${o.needsAck ? (o.printedWithoutAck ? 'Bon gedruckt' : 'Quittieren') : 'Bon gedruckt'}</b>${o.needsAck ? (o.printedWithoutAck ? 'ohne Quittung' : `noch ${o.ackLeftLabel}`) : 'quittiert'}</li>
        <li><b>${third}</b>offen${o.dueLabel ? ` · ${o.isLater ? `${o.dueDayLabel} ` : ''}bis ${o.dueLabel}` : ''}</li>
      </ol>`;
  };

  // Grund einer Sperre und Kasse-Hinweis gehören zur Haupthandlung (Vorleser hört beides beim Fokus).
  const describedBy = (o) => {
    const ids = [
      o.blocked ? `why-${o.order_number}` : '',
      o.order_type !== 'delivery' && !o.needsAck ? `pay-${o.order_number}` : '',
    ].filter(Boolean);
    return ids.length ? ` aria-describedby="${ids.join(' ')}"` : '';
  };
  const sheet = (o) => `
    <button type="button" class="scrim" data-act="select" data-no="${o.order_number}" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <div class="sheet__head">
        <h2 id="sheet-title">Bestellung ${o.order_number}</h2>
        <button type="button" class="btn sheet__close" data-act="select" data-no="${o.order_number}" data-focus-key="close-${o.order_number}">Schließen</button>
      </div>
      ${stages(o)}
      ${o.is_preorder ? `<div class="note note--info">${I('calendar')}<div><b>Vorbestellung</b><span>${o.dueDayLong} · bis ${o.dueLabel}</span></div></div>` : ''}
      <ul class="lines" aria-label="Positionen">
        ${detailLines(o)}
      </ul>
      <div class="sum">
        ${o.feeLabel ? `<span>Liefergebühr ${o.zone.name}</span><span>${o.feeLabel}</span>` : ''}
        <span class="total">Summe</span><span class="total">${o.totalLabel}</span>
      </div>
      <div class="who">
        <p>${I('user')}<span>${o.name ? esc(o.name) : o.order_type === 'takeaway' ? 'ohne Namen (Mitnehmen)' : 'ohne Namen'}</span></p>
        ${o.phone ? `<p>${I('phone')}<span>${esc(window.fluvoPhone(o.phone))}</span></p>` : ''}
        ${o.addressDetail ? `<p>${I('pin')}<span>${esc(o.addressDetail)}${o.addressPending ? '<span class="warn-note who__flag">Adresse nachtragen</span>' : ''}</span></p>` : ''}
        ${o.note ? `<p class="ordernote">${I('note')}<span>${esc(o.note)}</span></p>` : ''}
      </div>
      <div class="sheet__actions">
        ${o.blocked ? `<p class="blocked" id="why-${o.order_number}">${esc(o.blocked)}</p>` : ''}
        ${o.order_type !== 'delivery' && !o.needsAck ? `<p class="sheet__pay" id="pay-${o.order_number}">${I('info')}<span>flovu kassiert nicht: ${o.totalLabel} an der Kasse des Restaurants.</span></p>` : ''}
        <button type="button" class="btn btn--big ${o.needsAck ? 'btn--attention' : 'btn--primary'}" ${runAttrs(o, o.next.key)}${describedBy(o)}>${o.needsAck ? I('check') : ''}${esc(o.next.label)}</button>
        <div class="secondary">${o.secondary.map((s) => `<button type="button" class="btn" ${runAttrs(o, s.key)}>${esc(s.label)}</button>`).join('')}</div>
      </div>
    </aside>`;

  // Angemeldete Person: kommt von der Seite „Anmelden“ (Prototyp: sessionStorage), sonst die Beispielperson.
  const signedIn = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('fluvo-staff') ?? 'null');
    } catch {
      return null;
    }
  })();

  // Stornieren (AP-042, FA-11): Grund aus der festen Liste ist Pflicht, Freitext nur bei „Sonstiges“
  // (getrennt gespeichert, nie im Ereignis). Kein Storno-Bon: die Küche erfährt es durch Zuruf.
  // sheet--line: „Stornieren“ bleibt unten stehen, auch wenn das Blatt scrollt.
  const MAX_CANCEL_NOTE = 200;
  // Nie abgeholt / Nicht zugestellt (AP-043, FA-15, K3): ended_unpaid mit Pflichtgrund, kein Storno; im
  // Tagesabschluss getrennt vom Storno gezählt (FA-16). Gleiches Blatt wie Stornieren.
  const END_TEXT = {
    cancel: () => ({
      title: (o) => `Bestellung ${o.order_number} stornieren`,
      noteTitle: 'Vorher mit der Küche klären.',
      noteText: 'Es gibt keinen Storno-Bon: der Küche Bescheid sagen.',
      confirm: 'Stornieren',
    }),
    unpaid: (o) =>
      o.order_type === 'delivery'
        ? {
            title: () => `Bestellung ${o.order_number} nicht zugestellt`,
            noteTitle: 'Für Lieferungen, die zurückkommen.',
            noteText:
              'Kein Storno: die Bestellung endet als nicht zugestellt und zählt im Tagesabschluss getrennt.',
            confirm: 'Als nicht zugestellt beenden',
          }
        : {
            title: () => `Bestellung ${o.order_number} nie abgeholt`,
            noteTitle: 'Kein Storno.',
            noteText:
              'Die Bestellung endet als nicht abgeholt und zählt im Tagesabschluss getrennt. Der Bon bleibt, wie er ist.',
            confirm: 'Als nie abgeholt beenden',
          },
  };
  const cancelSheet = (o, c) => {
    const unpaid = c.kind === 'unpaid';
    const reasons = unpaid
      ? window.fluvoData.UNPAID_REASONS.filter((r) => r.types.includes(o.order_type))
      : window.fluvoData.CANCEL_REASONS;
    const t = END_TEXT[c.kind](o);
    return `
    <button type="button" class="scrim" data-act="cback" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet sheet--line" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <div class="sheet__head">
        <h2 id="sheet-title">${t.title(o)}</h2>
        <button type="button" class="btn sheet__close" data-act="cback" data-no="${o.order_number}" data-focus-key="cback">Zurück</button>
      </div>
      <p class="cancel__what"><b>${o.order_number} · ${o.typeLabel}</b>${o.address ? ` · ${esc(o.addressFull)}` : o.name ? ` · ${esc(o.name)}` : o.addressFull ? ` · ${esc(o.addressFull)}` : ''} · ${o.totalLabel}</p>
      <div class="note note--info">${I('info')}<div><b>${t.noteTitle}</b><span>${t.noteText}</span></div></div>
      <div class="cancel">
        <h3 class="form__title" id="cancel-reason-title">Grund</h3>
        <div class="chips" role="group" aria-labelledby="cancel-reason-title">${reasons
          .map(
            (r) =>
              `<button type="button" class="btn" data-act="creason" data-reason="${r.key}" data-focus-key="creason-${r.key}" aria-pressed="${c.reason === r.key}">${esc(r.label)}</button>`,
          )
          .join('')}</div>
        ${
          c.reason === 'sonstiges'
            ? `<div class="field">
                <label class="field__label" for="cancel-note">Was ist passiert? <span class="field__opt">· freiwillig</span></label>
                <textarea class="field__input field__input--area" id="cancel-note" rows="2" maxlength="${MAX_CANCEL_NOTE}" aria-describedby="cancel-note-hint cancel-note-count">${esc(c.note)}</textarea>
                <p class="field__hint" id="cancel-note-hint">Bitte keine Namen, Telefonnummern oder Adressen.</p>
                <p class="field__hint" id="cancel-note-count">${c.note.length} von ${MAX_CANCEL_NOTE} Zeichen</p>
              </div>`
            : ''
        }
      </div>
      <div class="sheet__actions">
        ${o.blocked ? `<p class="blocked" id="cancel-why">${esc(o.blocked)}</p>` : !c.reason ? '<p class="blocked" id="cancel-why">Erst einen Grund wählen.</p>' : ''}
        <button type="button" class="btn btn--primary btn--big" data-act="cconfirm" data-focus-key="cconfirm"${o.blocked || !c.reason ? ' aria-disabled="true" aria-describedby="cancel-why"' : ''}>${t.confirm}</button>
      </div>
    </aside>`;
  };

  // „Erledigt heute“ führt in den Reiter „Heute“ (AP-044), statt die Liste hier ein zweites Mal zu zeigen.
  const todayHref = `../annahme-heute/index.html${new URLSearchParams(location.search).get('chrome') === '0' ? '?chrome=0' : ''}`;

  // Adresse nachtragen (AP-078, ADR 0040): Straße und Hausnummer zusammen, Stockwerk freiwillig. PLZ und
  // Ort stehen nur zum Lesen da, weil Zone, Gebühr und Summe an ihnen hängen. Nicht zu verwechseln mit
  // dem Nachtragen einer Übergabe nach dem Ausfall (lateSheet).
  const addressField = (a, key, label, { hint } = {}) => {
    const error = a.errors[key];
    const ids = [hint ? `addr-${key}-hint` : '', error ? `addr-${key}-error` : '']
      .filter(Boolean)
      .join(' ');
    return `
      <div class="field">
        <label class="field__label" for="addr-${key}">${label}</label>
        <input class="field__input" id="addr-${key}" type="text" autocomplete="off" enterkeyhint="done" data-addr="${key}" data-focus-key="addr-${key}" value="${esc(a[key])}"${ids ? ` aria-describedby="${ids}"` : ''}${error ? ' aria-invalid="true"' : ''} />
        ${hint ? `<p class="field__hint" id="addr-${key}-hint">${esc(hint)}</p>` : ''}
        ${error ? `<p class="field__error" id="addr-${key}-error">${esc(error)}</p>` : ''}
      </div>`;
  };
  const addressSheet = (o, a) => `
    <button type="button" class="scrim" data-act="aback" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet sheet--line" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="addr-what">
      <div class="sheet__head">
        <h2 id="sheet-title">Adresse nachtragen</h2>
        <button type="button" class="btn sheet__close" data-act="aback" data-no="${o.order_number}" data-focus-key="aback">Zurück</button>
      </div>
      <p class="cancel__what" id="addr-what"><b>Bestellung ${o.order_number} · ${o.typeLabel}</b>${o.name ? ` · ${esc(o.name)}` : ''} · ${o.totalLabel}</p>
      <div class="cancel">
        ${addressField(a, 'street', 'Straße')}
        ${addressField(a, 'house', 'Hausnummer')}
        ${addressField(a, 'floor', 'Stockwerk <span class="field__opt">(freiwillig)</span>', o.customer?.floor ? { hint: `Bisher ${o.customer.floor}. Leer lassen behält es.` } : {})}
        <p class="form__hint">Zone: ${esc(o.placeLabel)}. Die Zone bleibt, die Summe ändert sich nicht. Später lässt sich die Adresse über „Ändern“ im Detailblatt korrigieren.</p>
      </div>
      <div class="sheet__actions">
        <button type="button" class="btn btn--primary btn--big" data-act="asave" data-focus-key="asave">Adresse speichern</button>
      </div>
    </aside>`;

  // Nach dem Ausfall (AP-045, FA-15 4d): Übergabe mit Uhrzeit aus dem Ausfall nachtragen, markiert
  // „nachgetragen“. Oder „gerade eben“, dann wie sonst mit Rückgängig.
  const lateSheet = (o, v) => {
    const what = o.next.label.toLowerCase();
    return `
    <button type="button" class="scrim" data-act="lateback" tabindex="-1" aria-hidden="true"></button>
    <aside class="sheet sheet--line" role="dialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="late-text">
      <div class="sheet__head">
        <h2 id="sheet-title">Bestellung ${o.order_number}: wann ${what}?</h2>
        <button type="button" class="btn sheet__close" data-act="lateback" data-no="${o.order_number}" data-focus-key="lateback">Zurück</button>
      </div>
      <p id="late-text">Das Internet war von ${v.outage.fromLabel} bis ${v.outage.toLabel} weg. Wurde die Bestellung in dieser Zeit ${what}, die ungefähre Uhrzeit wählen. Sie wird als „nachgetragen“ markiert.</p>
      <div class="cancel">
        <h3 class="form__title" id="late-times">Während des Ausfalls, ungefähr</h3>
        <div class="chips" role="group" aria-labelledby="late-times">${v.outage.times
          .map(
            (x) =>
              `<button type="button" class="btn" data-act="lateat" data-no="${o.order_number}" data-key="${o.next.key}" data-at="${x.label}" data-focus-key="lateat-${x.label}">${x.label}</button>`,
          )
          .join('')}</div>
        <p class="form__hint">${gapTag('advanceOrder kennt keinen Nachtrag mit Uhrzeit; collected_late hängt am stillgelegten Kassieren (ADR 0033).')}</p>
      </div>
      <div class="sheet__actions">
        <button type="button" class="btn btn--primary btn--big" data-act="latenow" data-no="${o.order_number}" data-key="${o.next.key}" data-focus-key="latenow">Gerade eben ${what}</button>
      </div>
    </aside>`;
  };

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['leer', 'Leer'],
    ['hinweis', 'Hinweis'],
    ['offline', 'Offline'],
    ['stoss', 'Stoßzeit'],
    ['storno', 'Stornieren'],
    ['nieabgeholt', 'Nie abgeholt'],
    ['nichtzugestellt', 'Nicht zugestellt'],
    ['zurueck', 'Wieder verbunden'],
    ['nachtragen', 'Ausfall · Uhrzeit der Übergabe'],
    ['vortag', 'Vortag offen'],
    ['unvollstaendig', 'Bestellung nicht anzeigbar'],
    ['adressedetail', 'Adresse · Detail 0428'],
    ['adressenachtrag', 'Adresse · Blatt 0428'],
    ['adresseluecken', 'Adresse · alle Lücken'],
    ['vorbestellung', 'Vorbestellung · gleich fällig'],
    ['vorbestellungspaeter', 'Vorbestellung · heute keine'],
    ['kombi', 'Kombi · Detail 0415'],
    ['kombinotbetrieb', 'Kombi · Notbetrieb'],
    ['tonaus', 'Live · Ton gesperrt'],
    ['standalt', 'Live · Stand nicht abrufbar'],
    ...calls.states,
  ];

  window.fluvoApp.start((v, ui) => {
    const staff = { ...v.staff, ...(signedIn ?? {}) };
    const ack = v.open.filter((o) => o.needsAck);
    const counter = v.open.filter(
      (o) => !o.needsAck && !o.is_preorder && o.order_type !== 'delivery',
    );
    const deliver = v.open.filter(
      (o) => !o.needsAck && !o.is_preorder && o.order_type === 'delivery',
    );
    const preToday = v.open
      .filter((o) => !o.needsAck && o.is_preorder && !o.isLater)
      .sort((a, b) => a.dueAt - b.dueAt);
    const preLater = v.open.filter((o) => o.isLater);
    const picked = ui.picked ? v.open.find((o) => o.order_number === ui.selected) : null;
    const notes = v.alerts.filter((a) => a.kind !== 'unacked');
    return `
      ${window.fluvoAccess.banner({ restaurant: v.restaurant })}
      <header class="top">
        ${window.fluvoBrand(LOGO, 'Annahme')}
        <p class="top__meta"><b>${esc(v.restaurant)}</b> · ${v.businessDateLabel} · ${v.nowLabel}</p>
        <div class="top__right">
          ${openDrafts ? `<a class="btn btn--attention top__resume" href="${resumeHref}">${I('note')}${openDrafts === 1 ? 'Offene Eingabe' : `${openDrafts} offene Eingaben`}</a>` : ''}
          <div class="seg seg--new" role="group" aria-label="Neue Bestellung">${v.newOrderTypes.map((t) => `<button type="button" class="btn" ${newAttrs(v, t)}>${I('plus')} ${t.label}</button>`).join('')}</div>
        </div>
      </header>
      ${window.fluvoLiveNotes({ ringing: v.online ? ack.length : 0, ...window.fluvoLiveStates[new URLSearchParams(location.search).get('state')] })}
      ${
        // Offline ist Pflicht-Meldung (FA-14) und steht deshalb über der Jetzt-Leiste.
        notes.some((a) => a.kind === 'offline')
          ? `<div class="notes">${notes.filter((a) => a.kind === 'offline').map(noteHtml).join('')}</div>`
          : ''
      }
      ${nowBar(v, ack, ui)}
      ${notes.some((a) => a.kind !== 'offline') ? `<div class="notes">${notes.filter((a) => a.kind !== 'offline').map(noteHtml).join('')}</div>` : ''}
      ${
        // Unvollständig gespeichert (ADR 0041, Ergänzung 2026-11-10): ohne Nummer und Daten, nur was zu tun ist.
        // Nummer und Beenden liegen beim Inhaber.
        new URLSearchParams(location.search).get('state') === 'unvollstaendig'
          ? `<div class="notes"><div class="note note--warning">${I('note')}<div><b>Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.</b></div></div></div>`
          : ''
      }
      <main>
      ${
        v.open.length
          ? `<h1 class="visually-hidden">Übersicht</h1>
            ${calls.section()}
            <div class="lanes">
              ${lane('ack', 'lane--ack', 'Quittieren', 'ai', ack, ui, 'Alles quittiert. Neue KI-Bestellungen erscheinen oben mit Ton.')}
              ${lane('counter', 'lane--counter', 'Abholung und Mitnehmen', 'pickup', counter, ui, 'Niemand wartet am Tresen.')}
              ${lane('deliver', 'lane--deliver', 'Lieferungen', 'delivery', deliver, ui, 'Keine Lieferung offen.')}
              ${preLane(preToday, preLater, ui)}
            </div>`
          : `${calls.section()}<div class="empty"><h1>${calls.waiting() ? 'Noch keine Bestellung heute.' : 'Alles im Fluss. Noch keine Bestellung heute.'}</h1><p>Angemeldet seit ${staff.sinceLabel}. Die nächste KI-Bestellung erscheint oben in der Jetzt-Leiste, mit Ton und Restzeit. Eine Bestellung von Hand beginnt oben rechts.</p></div>`
      }
      </main>
      <footer class="foot">${calls.doneList()}${v.done.length ? `<a class="btn foot__all" href="${todayHref}">${I('calendar')}Erledigt heute: ${v.done.length} · alle ${v.done.length + v.open.length - preLater.length} von heute ansehen</a>` : ''}</footer>
      ${
        // Im Betreiber-Zugriff ist keine Person angemeldet: die Leiste zeigt nur die Ansichten.
        window.fluvoNav('orders', window.fluvoAccess.on ? null : staff, calls.count())
      }
      ${calls.sheet()}
      ${calls.toast()}
      ${ui.late ? lateSheet(v.open.find((o) => o.order_number === ui.late.no), v) : ''}
      ${
        ui.address
          ? addressSheet(
              v.open.find((o) => o.order_number === ui.address.no),
              ui.address,
            )
          : ui.cancel
            ? cancelSheet(
                v.open.find((o) => o.order_number === ui.cancel.no),
                ui.cancel,
              )
            : picked
              ? sheet(picked)
              : ''
      }
      ${
        ui.undo
          ? `<div class="toast toast--undo"><span aria-hidden="true">${esc(ui.toast)}</span><button type="button" class="btn toast__undo" data-act="undo" data-focus-key="undo">Rückgängig<span class="visually-hidden">: Bestellung ${ui.undo.no} wieder öffnen</span></button></div>`
          : ui.toast
            ? `<div class="toast" aria-hidden="true">${esc(ui.toast)}</div>`
            : ''
      }`;
  }, { withLater: true });
  // Vorführung „Kombi · Detail 0415“: Blatt gleich offen, wie nach einem Tipp auf die Zeile.
  if (STATE === 'kombi') document.querySelector('[data-focus-key="sel-0415"]')?.click();
})();
