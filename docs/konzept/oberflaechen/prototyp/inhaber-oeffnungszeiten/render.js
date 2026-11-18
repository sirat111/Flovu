// Prototyp K10 · Inhaber · Öffnungszeiten und Urlaub (FA-18). Feste Wochenregel (nur der Inhaber) und datierte
// Ausnahmen (auch die Annahme). Ein Tag kann mehrere Fenster haben, ein Fenster darf über Mitternacht gehen und
// gehört dann zum Beginntag. Trifft eine Sperrzeit angenommene Vorbestellungen, warnt flovu vor dem Speichern
// und nennt sie; storniert wird nichts automatisch. Formen nach opening-hours.ts, Pflege fehlt (Q47).
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['tag', 'Tag bearbeiten'],
    ['grenze', 'Tagesgrenze'],
    ['ausnahme', 'Ausnahme neu'],
    ['warnung', 'Vorbestellungen'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  // Reihenfolge Mo bis So; `weekday` wie im Schema (0 = Sonntag).
  const week = [
    { weekday: 1, name: 'Montag', windows: [] },
    { weekday: 2, name: 'Dienstag', windows: [['11:30', '14:00'], ['17:00', '22:00']] },
    { weekday: 3, name: 'Mittwoch', windows: [['11:30', '14:00'], ['17:00', '22:00']] },
    { weekday: 4, name: 'Donnerstag', windows: [['11:30', '14:00'], ['17:00', '22:00']] },
    { weekday: 5, name: 'Freitag', windows: [['17:00', '23:00']] },
    { weekday: 6, name: 'Samstag', windows: [['17:00', '01:00']] },
    { weekday: 0, name: 'Sonntag', windows: [['12:00', '22:00']] },
  ];
  const CUTOFF = '04:00';
  const KINDS = { urlaub: 'Urlaub', feiertag: 'Feiertag', ruhetag: 'Einmal geschlossen', sonderzeit: 'Andere Zeiten' };

  const closures = [
    { id: 'c1', kind: 'feiertag', from: '2026-12-24', to: '2026-12-24', by: 'Jana, Annahme' },
    { id: 'c2', kind: 'sonderzeit', from: '2026-12-31', to: '2026-12-31', open: '17:00', close: '20:00', by: 'Sven' },
    { id: 'c3', kind: 'urlaub', from: '2027-01-11', to: '2027-01-24', by: 'Sven' },
  ];
  // Erfundene Vorbestellungen für die Warnung (Ausnahme 4a).
  const PREORDERS = [
    { no: '0422', at: '2026-10-20', label: 'Di 20.10. · 18:30', who: 'Marta Beispiel', phone: '23125 017', what: 'Lieferung · 34,50 €' },
    { no: '0425', at: '2026-10-21', label: 'Mi 21.10. · 12:15', who: 'Firma Musterbau', phone: '23125 042', what: 'Abholung · 86,00 €' },
  ];

  const ui = { sheet: null, online: s !== 'offline' };
  const why = () => (ui.online ? null : O.OFFLINE_WHY);
  const dateLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(',', '');

  const openDay = (weekday, back, extra = {}) => {
    const d = week.find((x) => x.weekday === weekday);
    ui.sheet = { kind: 'day', weekday, back, windows: d.windows.map(([a, b]) => ({ a, b })), errors: {}, ...extra };
  };
  const openClosure = (extra = {}) => {
    ui.sheet = { kind: 'closure', back: 'newclosure', ckind: 'urlaub', from: '', to: '', open: '', close: '', errors: {}, ...extra };
  };
  if (s === 'tag') openDay(2, 'day-2');
  if (s === 'grenze') openDay(6, 'day-6', { windows: [{ a: '17:00', b: '05:00' }], errors: { 0: `Die Tagesgrenze um ${CUTOFF} liegt in diesem Fenster. Der Geschäftstag würde mitten im Betrieb umschlagen.` } });
  if (s === 'ausnahme') openClosure();
  if (s === 'warnung') openClosure({ from: '2026-10-19', to: '2026-10-25', confirm: true, hits: PREORDERS });

  const midnight = (a, b) => a && b && b < a;
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const TODAY = 5; // Freitag: Der Prototyp spielt am Fr 16.10.
  const dateShort = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.,', '');

  // Prüft ein Fenster gegen die Tagesgrenze; Überlappung prüft der Vergleich der sortierten Fenster.
  const checkDay = (f) => {
    const errors = {};
    f.windows.forEach((w, n) => {
      if (!w.a || !w.b) errors[n] = 'Bitte Von und Bis ausfüllen.';
      else if (w.a === w.b) errors[n] = 'Von und Bis dürfen nicht gleich sein.';
      else {
        const c = toMin(CUTOFF);
        const a = toMin(w.a);
        const b = toMin(w.b);
        const inside = a < b ? c > a && c < b : c > a || c < b;
        if (inside) errors[n] = `Die Tagesgrenze um ${CUTOFF} liegt in diesem Fenster. Der Geschäftstag würde mitten im Betrieb umschlagen.`;
      }
    });
    if (!Object.keys(errors).length) {
      const sorted = f.windows.map((w) => [toMin(w.a), midnight(w.a, w.b) ? toMin(w.b) + 1440 : toMin(w.b)]).sort((x, y) => x[0] - y[0]);
      for (let n = 1; n < sorted.length; n += 1)
        if (sorted[n][0] < sorted[n - 1][1]) errors[n] = 'Dieses Fenster überschneidet sich mit einem anderen.';
    }
    return errors;
  };

  // Balken von Tagesgrenze zu Tagesgrenze: Ein Fenster über Mitternacht bleibt so an einem Stück. Nur
  // Anschauung für Sehende, die Zeiten stehen als Text daneben.
  const dayBar = (windows) => `<span class="daybar" aria-hidden="true">${windows
    .map(([a, b]) => {
      const from = (toMin(a) - toMin(CUTOFF) + 1440) % 1440;
      const len = (toMin(b) - toMin(a) + 1440) % 1440;
      return `<span style="left:${(from / 14.4).toFixed(1)}%;width:${(len / 14.4).toFixed(1)}%"></span>`;
    })
    .join('')}</span>`;

  const weekPanel = () => `
    <section class="panel" aria-labelledby="h-week">
      <h2 id="h-week">Woche ${O.gap('Pflegebefehl für Öffnungszeiten fehlt (Q47); isOpenAt und das Schema stehen.')}</h2>
      <ul class="week">${week
        .map(
          (d) => `<li>
            <button type="button" class="dayrow${d.weekday === TODAY ? ' dayrow--today' : ''}" data-act="day" data-weekday="${d.weekday}" data-focus-key="day-${d.weekday}" aria-haspopup="dialog">
              <span class="dayrow__text"><b>${esc(d.name)}${d.weekday === TODAY ? ' · heute' : ''}</b>${d.windows.length ? `<span>${esc(d.windows.map(([a, b]) => `${a} bis ${b}`).join(', '))}</span>` : '<span class="is-rest">Ruhetag</span>'}</span>
              ${I('chevron')}
              ${dayBar(d.windows)}
            </button>
          </li>`,
        )
        .join('')}</ul>
      <p class="panel__hint">Heute früher schließen? Das geht über den <a href="${O.link('inhaber-ki')}">Annahmestopp</a>.</p>
    </section>`;

  const closurePanel = () => `
    <section class="panel" aria-labelledby="h-closures">
      <div class="panel__head">
        <h2 id="h-closures">Urlaub und einzelne Tage ${O.gap('Datierte Ausnahmen: Tabelle und Schema stehen, Pflegebefehl und Inhaber-Protokoll fehlen.')}</h2>
        ${O.btn({ label: 'Eintragen', act: 'newclosure', icon: 'plus', why: why(), popup: true })}
      </div>
      ${
        closures.length
          ? `<ul class="setrows">${closures
              .map(
                (c) => `<li class="setrow setrow--icon">
                  <span class="setrow__ic">${I(c.kind === 'sonderzeit' ? 'clock' : 'calendar')}</span>
                  <div class="setrow__main">
                    <b>${c.from === c.to ? esc(dateShort(c.from)) : `${esc(dateShort(c.from))} bis ${esc(dateShort(c.to))}`}</b>
                    <span>${esc(KINDS[c.kind])}${c.kind === 'sonderzeit' ? `: ${esc(c.open)} bis ${esc(c.close)}` : ''} · ${esc(c.by)}</span>
                    ${c.hits ? `<span class="is-warn">${c.hits} Vorbestellungen betroffen</span>` : ''}
                  </div>
                  <div class="setrow__acts">${O.btn({ label: 'Entfernen', act: 'delclosure', data: { id: c.id }, key: `del-${c.id}`, why: why(), srLabel: KINDS[c.kind] })}</div>
                </li>`,
              )
              .join('')}</ul>`
          : '<p class="panel__hint">Nichts eingetragen.</p>'
      }
    </section>`;

  const daySheet = () => {
    const f = ui.sheet;
    const d = week.find((x) => x.weekday === f.weekday);
    return O.sheet({
      title: d.name,
      sub: 'Gilt ab dem nächsten Anruf.',
      body: `
        ${
          f.windows.length
            ? f.windows
                .map(
                  (w, n) => `<div class="sheet__group">
                    <div class="sheet__row sheet__row--end">
                      ${O.field({ id: `w-a-${n}`, bind: `a:${n}`, label: 'Von', type: 'time', value: w.a, describedBy: f.errors[n] ? `w-err-${n}` : null })}
                      ${O.field({ id: `w-b-${n}`, bind: `b:${n}`, label: 'Bis', type: 'time', value: w.b })}
                      <button type="button" class="btn" data-act="wdel" data-n="${n}" data-focus-key="wdel-${n}" title="Zeitfenster entfernen">${I('close')}<span class="visually-hidden">Zeitfenster ${n + 1} entfernen</span></button>
                    </div>
                    ${midnight(w.a, w.b) ? `<p class="panel__hint">Geht über Mitternacht und gehört ganz zum ${esc(d.name)}.</p>` : ''}
                    ${f.errors[n] ? `<p class="field__error" id="w-err-${n}" role="alert">${esc(f.errors[n])}</p>` : ''}
                  </div>`,
                )
                .join('')
            : '<p class="panel__hint">Ruhetag: An diesem Tag ist geschlossen.</p>'
        }
        <div>${O.btn({ label: 'Zeitfenster hinzufügen', act: 'wadd', icon: 'plus' })}</div>
        ${f.windows.length ? `<p class="panel__hint">Ohne Zeitfenster ist der Tag Ruhetag.</p>` : ''}`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Speichern', act: 'daysave', kind: 'primary', big: true, why: why() })}`,
    });
  };

  const closureSheet = () => {
    const f = ui.sheet;
    if (f.confirm) {
      return O.sheet({
        title: 'Vorbestellungen liegen in dieser Zeit',
        sub: `${esc(KINDS[f.ckind])} ${esc(dateLabel(f.from))} bis ${esc(dateLabel(f.to))}`,
        describedBy: 'hit-text',
        body: `<div class="note note--warning" id="hit-text">${I('alert')}<div><b>flovu storniert nichts und informiert niemanden</b><span>Kunden anrufen musst du selbst.</span></div></div>
          <ul class="setrows">${f.hits
            .map((h) => `<li class="setrow"><div class="setrow__main"><b>${esc(h.no)} · ${esc(h.label)}</b><span>${esc(h.who)} · ${esc(h.phone)}</span><span>${esc(h.what)}</span></div></li>`)
            .join('')}</ul>`,
        actions: O.btn({ label: 'Trotzdem eintragen', act: 'closuresave', data: { force: 1 }, key: 'closureforce', kind: 'attention', big: true, why: why() }),
      });
    }
    return O.sheet({
      title: 'Urlaub oder einzelner Tag',
      body: `
        <div class="sheet__group">
          <h3 id="c-kind">Was ist?</h3>
          <div class="chips" role="group" aria-labelledby="c-kind">${Object.entries(KINDS)
            .map(([k, l]) => O.pick({ label: l, act: 'ckind', data: { key: k }, key: `ckind-${k}`, on: f.ckind === k }))
            .join('')}</div>
        </div>
        <div class="sheet__row">
          ${O.field({ id: 'c-from', bind: 'from', label: 'Von', type: 'date', value: f.from, error: f.errors.from })}
          ${O.field({ id: 'c-to', bind: 'to', label: 'Bis', type: 'date', value: f.to, error: f.errors.to, hint: 'Leer: nur dieser eine Tag' })}
        </div>
        ${
          f.ckind === 'sonderzeit'
            ? `<div class="sheet__row">
                ${O.field({ id: 'c-open', bind: 'open', label: 'Geöffnet von', type: 'time', value: f.open, error: f.errors.open })}
                ${O.field({ id: 'c-close', bind: 'close', label: 'bis', type: 'time', value: f.close, error: f.errors.close })}
              </div>`
            : '<p class="panel__hint">An diesen Tagen ist ganz geschlossen.</p>'
        }`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Eintragen', act: 'closuresave', kind: 'primary', big: true, why: why() })}`,
    });
  };

  const render = () => `
    ${O.head({ title: 'Öffnungszeiten und Urlaub' })}
    <main class="page">
      ${ui.online ? '' : `<div class="notes">${O.offlineNote()}</div>`}
      <div class="page__grid">
        ${weekPanel()}
        ${closurePanel()}
      </div>
    </main>
    ${ui.sheet?.kind === 'day' ? daySheet() : ui.sheet?.kind === 'closure' ? closureSheet() : ''}`;

  const app = O.mount({
    ui,
    render,
    onInput(key, value) {
      const f = ui.sheet;
      if (!f) return;
      if (key.startsWith('a:')) f.windows[Number(key.slice(2))].a = value;
      else if (key.startsWith('b:')) f.windows[Number(key.slice(2))].b = value;
      else f[key] = value;
    },
    acts: {
      day({ weekday, focusKey }) {
        openDay(Number(weekday), focusKey);
        return 'sheetclose';
      },
      wadd() {
        const f = ui.sheet;
        f.windows.push({ a: '', b: '' });
        return `w-a-${f.windows.length - 1}`;
      },
      wdel({ n }) {
        ui.sheet.windows.splice(Number(n), 1);
        ui.sheet.errors = {};
        return 'wadd';
      },
      daysave() {
        const f = ui.sheet;
        f.errors = checkDay(f);
        const first = Object.keys(f.errors)[0];
        if (first !== undefined) return `w-a-${first}`;
        const d = week.find((x) => x.weekday === f.weekday);
        d.windows = f.windows.map((w) => [w.a, w.b]).sort((x, y) => x[0].localeCompare(y[0]));
        const back = f.back;
        ui.sheet = null;
        app.toast(`${d.name} gespeichert. Gilt ab dem nächsten Anruf.`);
        return back;
      },
      newclosure() {
        openClosure();
        return 'ckind-urlaub';
      },
      ckind({ key, focusKey }) {
        ui.sheet.ckind = key;
        return focusKey;
      },
      closuresave({ force }) {
        const f = ui.sheet;
        const errors = {};
        if (!f.from) errors.from = 'Bitte ein Datum wählen.';
        const to = f.to || f.from;
        if (f.from && to < f.from) errors.to = 'Bis darf nicht vor Von liegen.';
        if (f.ckind === 'sonderzeit') {
          if (!f.open) errors.open = 'Bitte eine Uhrzeit wählen.';
          if (!f.close) errors.close = 'Bitte eine Uhrzeit wählen.';
        }
        f.errors = errors;
        if (Object.keys(errors).length) return errors.from ? 'c-from' : errors.to ? 'c-to' : errors.open ? 'c-open' : 'c-close';
        // Sperrzeit gegen angenommene Vorbestellungen: erst warnen und nennen, dann speichern.
        const hits = f.ckind === 'sonderzeit' ? [] : PREORDERS.filter((p) => p.at >= f.from && p.at <= to);
        if (hits.length && !force) {
          f.confirm = true;
          f.hits = hits;
          f.to = to;
          return 'sheetclose';
        }
        closures.push({
          id: `c${Date.now()}`,
          kind: f.ckind,
          from: f.from,
          to,
          by: 'Sven',
          hits: hits.length || undefined,
          ...(f.ckind === 'sonderzeit' ? { open: f.open, close: f.close } : {}),
        });
        closures.sort((x, y) => x.from.localeCompare(y.from));
        ui.sheet = null;
        app.toast(hits.length ? `Eingetragen. ${hits.length} Vorbestellungen bleiben bestehen.` : 'Eingetragen.');
        return 'newclosure';
      },
      delclosure({ id }) {
        closures.splice(closures.findIndex((c) => c.id === id), 1);
        app.toast('Eintrag entfernt. Es gilt wieder die Wochenregel.');
        return 'newclosure';
      },
    },
  });
})();
