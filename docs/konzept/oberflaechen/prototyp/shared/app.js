// Gemeinsamer Ablauf aller Varianten: Zustand lesen, Ansicht rechnen, Klicks nachspielen.
// Eine Variante liefert nur `render(view, ui)` als HTML-String und setzt in ihrem Markup
// data-act="select|run|new" (+ data-no, data-key). So verhalten sich alle fuenf gleich.
(function () {
  const ICONS = {
    phone:
      '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    ai: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9.5 16h5"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 4 16.5L2.5 13a1.5 1.5 0 0 1 2.6-1.5L8 15"/>',
    delivery:
      '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l-2-7H9M15 6h3l3 8M6 14l3-4"/>',
    pickup: '<path d="M6 8h12l-1 13H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    takeaway: '<path d="M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18M9 20v-6h6v6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    printer: '<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>',
    offline:
      '<path d="M2 8.5a15 15 0 0 1 5-3M22 8.5A15 15 0 0 0 12 5M5 12a10 10 0 0 1 4-2.5M19 12a10 10 0 0 0-3-2M8.5 15.5a5 5 0 0 1 7 0M12 19h.01M3 3l18 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    note: '<path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4M8 12h8M8 16h5"/>',
    pin: '<path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    minus: '<path d="M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/>',
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10M10 20v-6h4v6"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M9 8h7M9 12h5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
    log: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2.5h6v3H9zM9 11h6M9 15h6"/>',
    tablet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M11 18h2"/>',
    mobile: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    tag: '<path d="M3 12.5V4h8.5L21 13.5 13.5 21 3 12.5Z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3Z"/>',
  };
  window.fluvoIcon = (name, cls = 'icon') =>
    `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

  // Tipp aufs Logo führt zur Bereichswahl (ADR 0050). Wer so den Inhaber-Bereich verlässt, ist abgemeldet;
  // die Bereichswahl beendet die Sitzung und meldet es. Vor der PIN (Anmeldung) gibt es nichts abzumelden.
  window.fluvoBrand = (logo, area, signsOut = area === 'Inhaber') => {
    const q = [signsOut ? 'von=inhaber' : '', new URLSearchParams(location.search).get('chrome') === '0' ? 'chrome=0' : '']
      .filter(Boolean)
      .join('&');
    return `<a class="brand" href="../bereichswahl/index.html${q ? `?${q}` : ''}" title="Zur Bereichswahl">${logo}<span class="brand__word">flovu</span><span class="visually-hidden">, ${area}. Zur Bereichswahl</span></a>`;
  };

  // Rufnummer ohne Ortsvorwahl des Restaurants zeigen (Sirat 2026-10-18): „+49 30 23125 017“ wird
  // „23125 017“, fremde Vorwahlen und Handynummern mit 0 („0151 …“). Ortsvorwahl 030 erfunden
  // (Testbereich); im Produkt eine Einstellung je Restaurant, gespeichert wird die volle Nummer.
  const AREA_CODE = '30';
  window.fluvoPhone = (p) => {
    const m = /^\+49\s*(\d+)\s+(.*)$/.exec(p ?? '');
    if (!m) return p;
    return m[1] === AREA_CODE ? m[2] : `0${m[1]} ${m[2]}`;
  };

  window.fluvoApp = {
    // withLater: Vorbestellungen späterer Tage zählen zu den offenen Zeilen dieser Seite (Übersicht).
    start(render, { withLater = false } = {}) {
      const root = document.getElementById('app');
      const state = window.fluvoState();
      // Geänderte Bestellungen kommen von der Seite „Ändern“ (Prototyp: sessionStorage, AP-042).
      let amended = {};
      try {
        amended = JSON.parse(sessionStorage.getItem('fluvo-amended') ?? '{}') ?? {};
      } catch {
        amended = {};
      }
      // Beendete Bestellungen merkt sich die Sitzung (Prototyp), damit „Heute“ (AP-044) sie zeigt. Nicht in
      // Vorführ-Zuständen, damit diese immer gleich aussehen.
      const PERSIST = !new URLSearchParams(location.search).get('state');
      let kept = {};
      try {
        kept = PERSIST ? (JSON.parse(sessionStorage.getItem('fluvo-ended') ?? '{}') ?? {}) : {};
      } catch {
        kept = {};
      }
      const ov = {
        acked: kept.acked ?? [],
        ended: kept.ended ?? {},
        minutes: {},
        reasons: kept.reasons ?? {},
        completed: kept.completed ?? {},
        amended,
      };
      const persist = () => {
        if (!PERSIST) return;
        try {
          sessionStorage.setItem(
            'fluvo-ended',
            JSON.stringify({
              ended: ov.ended,
              reasons: ov.reasons,
              acked: ov.acked,
              completed: ov.completed,
            }),
          );
        } catch {
          /* privater Modus */
        }
      };
      // picked: von Hand gewaehlt (fuer Varianten, die nur dann aufklappen); erneuter Tipp klappt zu.
      // cancel: { no, reason, note } solange das Blatt „Stornieren“ offen ist (FA-11).
      // late: { no } solange „wann übergeben?“ nach dem Ausfall offen ist (AP-045).
      // address: { no, street, house, floor, errors } solange „Adresse nachtragen“ offen ist (AP-078).
      const ui = {
        selected: null,
        picked: false,
        toast: null,
        timePick: null,
        cancel: null,
        late: null,
        address: null,
      };
      const openAddress = (no) => {
        const c = view().open.find((x) => x.order_number === no)?.customer;
        ui.address = {
          no,
          street: c?.street ?? '',
          house: c?.house_number ?? '',
          floor: '',
          errors: {},
        };
        ui.selected = no;
        ui.picked = true;
      };
      // Fokus ins erste leere Pflichtfeld; sind beide da, ins Stockwerk.
      const focusAddress = () => {
        const a = ui.address;
        root
          .querySelector(
            a.errors.street || !a.street
              ? '#addr-street'
              : a.errors.house || !a.house
                ? '#addr-house'
                : '#addr-floor',
          )
          ?.focus();
      };
      const closeAddress = () => {
        const { no } = ui.address;
        ui.address = null;
        paint();
        root.querySelector(`[data-focus-key="address-${no}"]`)?.focus();
      };
      const MAX_CANCEL_NOTE = 200; // MAX_END_REASON_NOTE_LENGTH
      // Feste Live-Region ausserhalb von #app, damit Ansagen beim Neuzeichnen nicht verloren gehen.
      const live = document.createElement('div');
      live.setAttribute('aria-live', 'polite');
      live.style.cssText =
        'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
      root.after(live);
      let toastTimer;
      // Für Teile einer Seite mit eigenem Zustand (Rückruf-Zettel): neu zeichnen, ansagen, und das laufende Rückgängig
      // abschließen, denn es gibt nur einen Platz für „Rückgängig“.
      window.fluvoApp.repaint = () => paint();
      window.fluvoApp.announce = (text) => (live.textContent = text);
      window.fluvoApp.closeToast = () => {
        clearTimeout(toastTimer);
        ui.undo = null;
        ui.toast = null;
      };

      const view = () => {
        const v = window.fluvoData.getView(state, ov);
        return withLater ? { ...v, open: [...v.open, ...v.later] } : v;
      };
      const paint = () => {
        persist();
        const v = view();
        if (!ui.selected || !v.open.some((o) => o.order_number === ui.selected))
          ui.selected = v.open[0]?.order_number ?? null;
        const focused = document.activeElement?.dataset?.focusKey;
        const before = root.querySelector('.sheet .sheet__close')?.dataset.no ?? null;
        root.innerHTML = render(v, ui);
        if (focused) root.querySelector(`[data-focus-key="${focused}"]`)?.focus();
        // Seitenblatt ist ein Dialog: Hintergrund inert, Fokus beim Öffnen hinein, beim Schließen
        // zurück auf die Zeile. Nur beim Wechsel, nicht bei jeder Aktion im Blatt (a11y-Prüfung).
        const sheet = root.querySelector('.sheet');
        for (const el of root.children)
          el.inert = Boolean(sheet) && !el.matches('.sheet, .scrim, .toast');
        if (sheet && !before) sheet.querySelector('.sheet__close')?.focus();
        if (!sheet && before) root.querySelector(`[data-focus-key="sel-${before}"]`)?.focus();
      };
      // Rückgängig (Sirat 2026-10-19): „Abgeholt/Übergeben/Geliefert“ ist ein Tipp; 5 Sekunden lang steht
      // „Rückgängig“ in der Meldung, erst danach geht advanceOrder an den Server (die Zustandsmaschine
      // kennt kein Zurück). Im Prototyp verschwindet die Bestellung sofort aus den Spalten.
      const UNDO_SECONDS = 5;
      const finishUndo = () => {
        const inToast = document.activeElement?.closest?.('.toast');
        ui.undo = null;
        ui.toast = null;
        paint();
        if (inToast)
          (root.querySelector('.now button, .row__open') ?? root.querySelector('.foot a'))?.focus();
      };
      const undoable = (no, msg) => {
        window.fluvoCallbacks?.closeUndo();
        ui.undo = { no };
        ui.toast = msg;
        live.textContent = `${msg} Rückgängig ist ${UNDO_SECONDS} Sekunden lang möglich.`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(finishUndo, UNDO_SECONDS * 1000);
      };
      const toast = (msg) => {
        ui.undo = null;
        ui.toast = msg;
        live.textContent = msg;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          ui.toast = null;
          paint();
        }, 4000);
      };

      // Zeitwahl der Jetzt-Leiste schließt mit Escape; der Fokus geht zurück auf die Uhrzeit.
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && ui.address) {
          e.stopPropagation();
          closeAddress();
          return;
        }
        if (e.key === 'Enter' && ui.address && e.target.matches('.field__input')) {
          e.preventDefault();
          root.querySelector('[data-act="asave"]')?.click();
          return;
        }
        if (e.key === 'Escape' && ui.late) {
          e.stopPropagation();
          const no = ui.late.no;
          ui.late = null;
          paint();
          root.querySelector(`[data-focus-key="sel-${no}"]`)?.focus();
          return;
        }
        if (e.key === 'Escape' && ui.cancel) {
          e.stopPropagation();
          const { no, kind } = ui.cancel;
          ui.cancel = null;
          paint();
          root.querySelector(`[data-focus-key="${kind}-${no}"]`)?.focus();
          return;
        }
        if (e.key !== 'Escape' || !ui.timePick) return;
        ui.timePick = null;
        paint();
        root.querySelector('[data-focus-key="now-time"]')?.focus();
      });

      root.addEventListener('click', (e) => {
        // Tipp außerhalb schließt die Zeitwahl.
        if (ui.timePick && !e.target.closest('.now__pick')) {
          ui.timePick = null;
          paint();
        }
        const el = e.target.closest('[data-act]');
        if (!el) return;
        // Zugesagte Zeit umstellen: gilt nur für diese Bestellung (rescheduleOrder, confirmed_minutes).
        if (el.dataset.act === 'timepick' || el.dataset.act === 'timeset') {
          const no = el.dataset.no;
          const before = view().open.find((x) => x.order_number === no);
          if (el.dataset.act === 'timepick') {
            ui.timePick = ui.timePick === no ? null : no;
            paint();
            if (ui.timePick) root.querySelector('.timepick__opt[aria-pressed="true"]')?.focus();
            return;
          }
          ui.timePick = null;
          if (before?.blocked) toast(before.blocked);
          else {
            ov.minutes[no] = Number(el.dataset.min);
            const o = view().open.find((x) => x.order_number === no);
            toast(`Bestellung ${no}: neue Zeit ${o.promisedLabel} (${o.promisedMinLabel}).`);
          }
          paint();
          root.querySelector('[data-focus-key="now-time"]')?.focus();
          return;
        }
        const { act, no, key } = el.dataset;
        const v = view();
        // ---------- Blatt „Adresse nachtragen“ (AP-078) ----------
        if (act === 'aback') {
          closeAddress();
          return;
        }
        if (act === 'asave') {
          const a = ui.address;
          const street = a.street.trim();
          const house = a.house.trim();
          a.errors = {
            ...(street ? {} : { street: 'Straße fehlt.' }),
            ...(house ? {} : { house: 'Hausnummer fehlt.' }),
          };
          if (a.errors.street || a.errors.house) {
            paint();
            focusAddress();
            live.textContent = [a.errors.street, a.errors.house].filter(Boolean).join(' ');
            return;
          }
          ov.completed[a.no] = { street, house, floor: a.floor.trim() };
          const { no: done } = a;
          ui.address = null;
          // Die Adresse selbst nie in die Meldung: sie läuft auch über die Live-Region.
          toast(`Adresse von Bestellung ${done} nachgetragen.`);
          paint();
          root.querySelector('.sheet__close')?.focus();
          return;
        }
        // ---------- Nach dem Ausfall: Übergaben nachtragen (AP-045) ----------
        if (act === 'recovered') {
          ov.recovered = true;
          toast('Übergaben nachgetragen.');
          paint();
          (root.querySelector('.now button, .row__open') ?? root.querySelector('.foot a'))?.focus();
          return;
        }
        if (act === 'lateback') {
          const back = ui.late.no;
          ui.late = null;
          paint();
          root.querySelector(`[data-focus-key="sel-${back}"]`)?.focus();
          return;
        }
        if (act === 'lateat') {
          const lno = el.dataset.no;
          ov.ended[lno] = el.dataset.key === 'deliver' ? 'delivered' : 'handed_over';
          ov.reasons[lno] = `nachgetragen, ca. ${el.dataset.at}`;
          ui.late = null;
          ui.picked = false;
          toast(`Bestellung ${lno} nachgetragen: ca. ${el.dataset.at}.`);
          paint();
          (root.querySelector('.now button, .row__open') ?? root.querySelector('.foot a'))?.focus();
          return;
        }
        if (act === 'latenow') {
          const lno = el.dataset.no;
          const lo = v.open.find((x) => x.order_number === lno);
          ov.ended[lno] = el.dataset.key === 'deliver' ? 'delivered' : 'handed_over';
          ui.late = null;
          ui.picked = false;
          undoable(lno, `Bestellung ${lno} ${lo.next.label.toLowerCase()}.`);
          paint();
          root.querySelector('.toast__undo')?.focus();
          return;
        }
        if (act === 'undo') {
          const back = ui.undo?.no;
          if (!back) return;
          delete ov.ended[back];
          clearTimeout(toastTimer);
          toast(`Bestellung ${back} wieder offen.`);
          paint();
          root.querySelector(`[data-focus-key="sel-${back}"]`)?.focus();
          return;
        }
        // ---------- Blatt „Stornieren“ ----------
        if (act === 'creason') {
          ui.cancel.reason = el.dataset.reason;
          paint();
          live.textContent = `Grund: ${el.textContent.trim()}`;
          return;
        }
        if (act === 'cback') {
          const { no: back, kind } = ui.cancel;
          ui.cancel = null;
          paint();
          root.querySelector(`[data-focus-key="${kind}-${back}"]`)?.focus();
          return;
        }
        if (act === 'cconfirm') {
          const c = ui.cancel;
          const o = v.open.find((x) => x.order_number === c.no);
          if (!c.reason) {
            live.textContent = 'Erst einen Grund wählen.';
            root.querySelector('[data-act="creason"]')?.focus();
            return;
          }
          if (o?.blocked) {
            toast(o.blocked);
            paint();
            return;
          }
          const unpaid = c.kind === 'unpaid';
          const list = unpaid ? window.fluvoData.UNPAID_REASONS : window.fluvoData.CANCEL_REASONS;
          ov.ended[c.no] = unpaid ? 'ended_unpaid' : 'cancelled';
          ov.reasons[c.no] = list.find((r) => r.key === c.reason).label;
          ui.cancel = null;
          ui.picked = false;
          toast(
            unpaid
              ? `Bestellung ${c.no} beendet: ${ov.reasons[c.no]}.`
              : `Bestellung ${c.no} storniert. Der Küche Bescheid sagen.`,
          );
          paint();
          (root.querySelector('.now button, .row__open') ?? root.querySelector('.foot a'))?.focus();
          return;
        }
        const o = v.open.find((x) => x.order_number === no);
        if (act === 'select') {
          ui.picked = !(ui.picked && ui.selected === no);
          ui.selected = no;
        }
        if (act === 'new') {
          // Eingabe von Hand (AP-039); offline bleibt es beim Hinweis auf Papier (FA-14).
          if (v.online) {
            // chrome=0 mitnehmen: in der Geräteansicht bleibt die Folgeseite im Rahmen ohne eigene Leiste.
            const chrome =
              new URLSearchParams(location.search).get('chrome') === '0' ? '&chrome=0' : '';
            location.href = `../annahme-bestellung/index.html?type=${el.dataset.type}${chrome}`;
            return;
          }
          toast('Offline: neue Bestellung bitte auf Papier aufnehmen.');
        }
        if (act === 'run' && o) {
          ui.selected = no;
          if (o.blocked && key === 'address')
            toast('Offline: Adresse erst mit Verbindung nachtragen.');
          else if (o.blocked && key !== 'amend') toast(o.blocked);
          else if (key === 'address') {
            openAddress(no);
            paint();
            focusAddress();
            return;
          } else if (key === 'acknowledge') {
            ov.acked.push(no);
            toast(`Bestellung ${no} quittiert. Bon wird gedruckt.`);
          } else if ((key === 'deliver' || key === 'handover') && v.recovery) {
            // Nach dem Ausfall erst fragen, wann übergeben wurde.
            ui.late = { no };
            ui.picked = true;
            paint();
            root.querySelector('[data-act="latenow"]')?.focus();
            return;
          } else if (key === 'deliver') {
            ov.ended[no] = 'delivered';
            ui.picked = false;
            undoable(no, `Bestellung ${no} geliefert.`);
            paint();
            root.querySelector('.toast__undo')?.focus();
            return;
          } else if (key === 'handover') {
            ov.ended[no] = 'handed_over';
            ui.picked = false;
            undoable(no, `Bestellung ${no} ${o.next.label.toLowerCase()}.`);
            paint();
            root.querySelector('.toast__undo')?.focus();
            return;
          } else if (key === 'unpaid' || key === 'cancel') {
            // Beide Enden mit Pflichtgrund nutzen dasselbe Blatt (kind: cancel | unpaid).
            ui.cancel = { kind: key, no, reason: null, note: '' };
            ui.picked = true;
            paint();
            root.querySelector('[data-act="creason"]')?.focus();
            return;
          } else if (key === 'amend') {
            // Ändern öffnet die Bestellung in der Eingabe von Hand (AP-042).
            const chrome =
              new URLSearchParams(location.search).get('chrome') === '0' ? '&chrome=0' : '';
            location.href = `../annahme-bestellung/index.html?amend=${no}${chrome}`;
            return;
          }
        }
        paint();
      });

      // Freitext beim Storno: nur mitschreiben, nicht neu zeichnen (Cursor und Tastatur bleiben).
      root.addEventListener('input', (e) => {
        if (ui.address && e.target.dataset.addr) {
          ui.address[e.target.dataset.addr] = e.target.value;
          return;
        }
        if (e.target.id !== 'cancel-note' || !ui.cancel) return;
        ui.cancel.note = e.target.value;
        const n = root.querySelector('#cancel-note-count');
        if (n) n.textContent = `${e.target.value.length} von ${MAX_CANCEL_NOTE} Zeichen`;
      });

      // Pflicht-Störungsmeldung (FA-14): Steht sie schon beim Laden da, liest ein Vorleser die Rolle alert
      // nicht vor. Deshalb Titel und Satz einmal über die dauerhafte Live-Region ansagen.
      const status = view().alerts.find((a) => a.kind === 'offline' || a.kind === 'reconnected');
      if (status) setTimeout(() => (live.textContent = `${status.title}. ${status.text}`), 600);
      // Vorführ-Zustände der Explorations-Leiste: Blatt gleich offen.
      const OPEN_AT_START = {
        storno: ['cancel', '0414'],
        nieabgeholt: ['unpaid', '0417'],
        nichtzugestellt: ['unpaid', '0414'],
        nachtragen: ['late', '0414'],
        adressedetail: ['detail', '0428'],
        adressenachtrag: ['address', '0428'],
      }[new URLSearchParams(location.search).get('state')];
      const openNo = new URLSearchParams(location.search).get('open');
      if (openNo && view().open.some((o) => o.order_number === openNo)) {
        ui.selected = openNo;
        ui.picked = true;
      }
      if (OPEN_AT_START) {
        ui.selected = OPEN_AT_START[1];
        ui.picked = true;
        if (OPEN_AT_START[0] === 'late') ui.late = { no: OPEN_AT_START[1] };
        else if (OPEN_AT_START[0] === 'address') openAddress(OPEN_AT_START[1]);
        else if (OPEN_AT_START[0] !== 'detail')
          ui.cancel = { kind: OPEN_AT_START[0], no: OPEN_AT_START[1], reason: null, note: '' };
      }
      paint();
      if (OPEN_AT_START) root.querySelector('[data-act="creason"], [data-act="latenow"]')?.focus();
      if (ui.address) focusAddress();
      // Rückkehr von „Ändern“: kurze Meldung (Prototyp: ?msg=…).
      const msg = new URLSearchParams(location.search).get('msg');
      if (msg) {
        toast(msg);
        paint();
        // Nach dem Neuladen nicht noch einmal melden.
        const clean = new URLSearchParams(location.search);
        clean.delete('msg');
        history.replaceState(null, '', `${location.pathname}${clean.size ? `?${clean}` : ''}`);
      }
    },
  };

  // Hilfen fuer die Markup-Erzeugung, damit Varianten weniger Wiederholung brauchen.
  window.h = {
    esc: (s) =>
      String(s ?? '').replace(
        /[&<>"]/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
      ),
    typeIcon: (t) => ({ delivery: 'delivery', pickup: 'pickup', takeaway: 'takeaway' })[t],
    runAttrs: (o, key) =>
      `data-act="run" data-no="${o.order_number}" data-key="${key}" data-focus-key="${key}-${o.order_number}"${o.blocked && key !== 'amend' ? ' aria-disabled="true"' : ''}`,
    selAttrs: (o, selected) =>
      `data-act="select" data-no="${o.order_number}" data-focus-key="sel-${o.order_number}" aria-pressed="${selected}"`,
    newAttrs: (v, t) =>
      `data-act="new" data-type="${t.key}" data-label="${t.label}" data-focus-key="new-${t.key}"${v.online ? '' : ' aria-disabled="true"'}`,
  };
})();
