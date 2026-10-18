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
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  };
  window.fluvoIcon = (name, cls = 'icon') =>
    `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

  window.fluvoApp = {
    start(render) {
      const root = document.getElementById('app');
      const state = window.fluvoState();
      const ov = { acked: [], ended: {} };
      // picked: von Hand gewaehlt (fuer Varianten, die nur dann aufklappen); erneuter Tipp klappt zu.
      const ui = { selected: null, picked: false, toast: null };
      // Feste Live-Region ausserhalb von #app, damit Ansagen beim Neuzeichnen nicht verloren gehen.
      const live = document.createElement('div');
      live.setAttribute('aria-live', 'polite');
      live.style.cssText =
        'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
      root.after(live);
      let toastTimer;

      const view = () => window.fluvoData.getView(state, ov);
      const paint = () => {
        const v = view();
        if (!ui.selected || !v.open.some((o) => o.order_number === ui.selected))
          ui.selected = v.open[0]?.order_number ?? null;
        const focused = document.activeElement?.dataset?.focusKey;
        root.innerHTML = render(v, ui);
        if (focused) root.querySelector(`[data-focus-key="${focused}"]`)?.focus();
      };
      const toast = (msg) => {
        ui.toast = msg;
        live.textContent = msg;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          ui.toast = null;
          paint();
        }, 4000);
      };

      root.addEventListener('click', (e) => {
        const el = e.target.closest('[data-act]');
        if (!el) return;
        const { act, no, key } = el.dataset;
        const v = view();
        const o = v.open.find((x) => x.order_number === no);
        if (act === 'select') {
          ui.picked = !(ui.picked && ui.selected === no);
          ui.selected = no;
        }
        if (act === 'new')
          toast(
            v.online
              ? `Neue Bestellung (${el.dataset.label}) öffnet die Eingabe. Nicht Teil dieses Screens.`
              : 'Offline: neue Bestellung bitte auf Papier aufnehmen.',
          );
        if (act === 'run' && o) {
          ui.selected = no;
          if (o.blocked && key !== 'amend') toast(o.blocked);
          else if (key === 'acknowledge') {
            ov.acked.push(no);
            toast(`Bestellung ${no} quittiert. Bon wird gedruckt.`);
          } else if (key === 'deliver') {
            ov.ended[no] = 'delivered';
            toast(`Bestellung ${no} als geliefert markiert.`);
          } else if (key === 'collect') {
            ov.ended[no] = 'handed_over';
            toast(`${o.totalLabel} bar kassiert. Bestellung ${no} übergeben.`);
          } else if (key === 'unpaid')
            toast(
              '„Nie abgeholt“ fragt als Nächstes den Pflichtgrund ab (nicht Teil dieses Screens).',
            );
          else if (key === 'cancel')
            toast('Stornieren fragt als Nächstes den Pflichtgrund ab (nicht Teil dieses Screens).');
          else if (key === 'amend')
            toast('Ändern öffnet die Bestellung in der Eingabe (nicht Teil dieses Screens).');
        }
        paint();
      });

      paint();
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
      `data-act="new" data-label="${t.label}" data-focus-key="new-${t.key}"${v.online ? '' : ' aria-disabled="true"'}`,
  };
})();
