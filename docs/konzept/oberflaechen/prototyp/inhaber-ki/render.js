// Prototyp K10 · Inhaber · KI und Annahmestopp (FA-13, FA-23). Zwei Schalter, die nicht verwechselt werden
// dürfen: Bei „KI aus“ nimmt das Personal selbst an, beim Annahmestopp nimmt niemand an, obwohl die KI
// rangeht und absagt. flovu schaltet die Leitung im Piloten nicht selbst: Die Seite zeigt den Tastencode des
// Telefonanbieters, erst „Hat es geklappt?“ setzt den Modus. Das Backend für beides fehlt noch ganz.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['code', 'Code wählen'],
    ['abweichung', 'Weicht ab'],
    ['stoppwahl', 'Stopp setzen'],
    ['stopp', 'Stopp aktiv'],
    ['pause', 'Tablet offline'],
    ['gesperrt', 'Betreiber-Sperre'],
    ['ohneanbieter', 'Anbieter fehlt'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  const st = O.store.get();
  if (s === 'abweichung') st.ki = { mode: 'now' };
  if (s === 'stopp') st.stop = { kind: 'delivery', since: '19:30' };

  const ui = {
    online: s !== 'offline',
    sheet: s === 'code' ? { kind: 'code', mode: 'after', seconds: 15, failed: false, back: 'ki-after' } : s === 'stoppwahl' ? { kind: 'stop', stop: 'all', back: 'stop-all' } : null,
    draftSeconds: st.ki.seconds ?? st.kiDefault,
  };
  const blocked = !ui.online ? O.OFFLINE_WHY : s === 'gesperrt' ? 'Vom Betreiber gesperrt: Das kann nur der Betreiber aufheben.' : null;
  const provider = s === 'ohneanbieter' ? null : 'Festnetz-Beispiel';
  const TARGET = '+49 30 23125 900';
  const TARGET_DIGITS = '+493023125900';
  const SECONDS = [5, 10, 15, 20];

  // Codes nach FA-13; das Muster hängt am hinterlegten Anbieter.
  const codeOf = (mode, seconds) =>
    mode === 'after' ? `*61*${TARGET_DIGITS}*${seconds}#` : mode === 'now' ? `*21*${TARGET_DIGITS}#` : '#61#';
  const modeLabel = (mode, seconds) => O.kiLabel({ mode, seconds });
  const atDefault = () => st.ki.mode === 'after' && st.ki.seconds === st.kiDefault;

  const notes = () => {
    const n = [];
    if (!ui.online) n.push(O.offlineNote());
    if (s === 'gesperrt')
      n.push(
        `<div class="note note--error" role="status">${I('error')}<div><b>Vom Betreiber gesperrt</b><span>Neue Bestellungen sind gestoppt. Aufheben kann nur der Betreiber.</span></div></div>`,
      );
    if (s === 'pause')
      n.push(
        `<div class="note note--warning" role="status">${I('offline')}<div><b>Annahme-Tablet nicht erreichbar</b><span>Die KI sagt ab, bis das Tablet wieder online ist.</span></div></div>`,
      );
    if (s === 'ohneanbieter')
      n.push(
        `<div class="note note--warning" role="status">${I('alert')}<div><b>Telefonanbieter ist nicht hinterlegt</b><span>Ohne ihn kein sicherer Code. Der Betreiber trägt ihn ein.</span></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const WAVE = `<svg class="wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;

  // Eine Sache groß: der Stopp vor der Abweichung vom Standard vor der Ruhe.
  const hero = () => {
    const on = st.ki.mode;
    const title = on === 'after' ? `KI nimmt nach ${st.ki.seconds} Sekunden ab` : on === 'now' ? 'KI nimmt alles sofort an' : 'KI ist aus';
    if (st.stop)
      return `<section class="now now--ack" aria-labelledby="h-now">
        ${I('alert', 'icon now__ic')}
        <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">Annahmestopp: ${esc(O.STOP_LABEL[st.stop.kind])}</b><span>Seit ${esc(st.stop.since)} · endet spätestens um 23:00</span></div>
        <div class="now__actions">${O.btn({ label: 'Aufheben', act: 'stopclear', kind: 'attention', why: blocked })}</div>
      </section>`;
    if (!atDefault())
      return `<section class="now now--ack" aria-labelledby="h-now">
        ${I('phone', 'icon now__ic')}
        <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">${esc(title)}</b><span>Heute abweichend · Standard ${st.kiDefault} Sekunden</span></div>
        <div class="now__actions">${O.btn({ label: 'Zum Standard', act: 'choose', data: { mode: 'after', seconds: st.kiDefault }, key: 'back-default', why: blocked, popup: true })}</div>
      </section>`;
    return `<section class="now now--calm" aria-labelledby="h-now">
      ${WAVE}
      <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">${esc(title)}</b><span>Annahme läuft normal</span></div>
    </section>`;
  };

  const choice = ({ act, data, key, icon, title, sub, on, popup = true }) => {
    const attrs = Object.entries(data)
      .map(([k, v]) => `data-${k}="${esc(v)}"`)
      .join(' ');
    return `<button type="button" class="choice" data-act="${act}" ${attrs} data-focus-key="${key}" aria-pressed="${Boolean(on)}"${popup ? ' aria-haspopup="dialog"' : ''}${blocked ? ` aria-disabled="true" data-why="${esc(blocked)}"` : ''}>
      <span class="choice__ic">${I(on ? 'check' : icon)}</span>
      <span class="choice__text"><b>${esc(title)}</b><span>${esc(sub)}</span></span>
      ${blocked ? `<span class="visually-hidden">. Gesperrt. ${esc(blocked)}</span>` : ''}
    </button>`;
  };

  const kiPanel = () => {
    const on = st.ki.mode;
    return `
    <section class="panel" aria-labelledby="h-ki">
      <h2 id="h-ki">Wann nimmt die KI ab? ${O.gap('Modus, Standardwert und Telefonanbieter fehlen im Backend; Ereignisse tenant.ai_ring_mode_set noch nicht gebaut.')}</h2>
      <div class="choices" role="group" aria-labelledby="h-ki">
        ${choice({ act: 'choose', data: { mode: 'after', seconds: st.kiDefault }, key: 'ki-after', icon: 'clock', title: 'Nach Sekunden', sub: 'wenn niemand rangeht', on: on === 'after' })}
        ${choice({ act: 'choose', data: { mode: 'now' }, key: 'ki-now', icon: 'ai', title: 'Sofort', sub: 'KI nimmt alles', on: on === 'now' })}
        ${choice({ act: 'choose', data: { mode: 'off' }, key: 'ki-off', icon: 'hand', title: 'Aus', sub: 'nur das Personal', on: on === 'off' })}
      </div>
      ${
        on === 'after'
          ? `<div class="chips" role="group" aria-label="Sekunden wählen">${SECONDS.map((x) =>
              O.pick({ label: `${x} s`, act: 'choose', data: { mode: 'after', seconds: x }, key: `ki-after-${x}`, on: st.ki.seconds === x, why: blocked }),
            ).join('')}</div>`
          : ''
      }
      <details class="more"${ui.openDefault ? ' open' : ''}>
        <summary>${I('chevron')}Standard: ${st.kiDefault} Sekunden</summary>
        <div class="more__body">
          <div class="chips" role="group" aria-label="Standard in Sekunden">${SECONDS.map((x) =>
            O.pick({ label: `${x} s`, act: 'setdefault', data: { seconds: x }, key: `def-${x}`, on: st.kiDefault === x, why: blocked }),
          ).join('')}</div>
        </div>
      </details>
      <p class="panel__hint">Nur während der Öffnungszeit. Sonst klingelt das Telefon durch.</p>
    </section>`;
  };

  const stopPanel = () => `
    <section class="panel" aria-labelledby="h-stop">
      <h2 id="h-stop">Annahmestopp ${O.gap('Stopp-Zustand, Ende beim Ladenschluss und Ereignisse intake_stop.set/cleared fehlen im Backend.')}</h2>
      <div class="choices choices--2" role="group" aria-labelledby="h-stop">
        ${choice({ act: 'stopask', data: { stop: 'delivery' }, key: 'stop-delivery', icon: 'delivery', title: O.STOP_LABEL.delivery, sub: 'Abholung läuft weiter', on: st.stop?.kind === 'delivery' })}
        ${choice({ act: 'stopask', data: { stop: 'all' }, key: 'stop-all', icon: 'error', title: O.STOP_LABEL.all, sub: 'niemand nimmt an', on: st.stop?.kind === 'all' })}
      </div>
      <p class="panel__hint">Nur für neue Bestellungen. Die KI sagt freundlich ab.</p>
    </section>`;

  const codeSheet = () => {
    const f = ui.sheet;
    const code = codeOf(f.mode, f.seconds);
    const noCode = !provider;
    return O.sheet({
      title: `KI: ${modeLabel(f.mode, f.seconds)}`,
      sub: `Diesen Code am <b>Restaurant-Telefon</b> wählen. flovu schaltet die Leitung nicht selbst.`,
      body: noCode
        ? `<p class="blocked">Telefonanbieter ist nicht hinterlegt. Ohne ihn zeigt flovu keinen Code, ein falscher Code könnte die Leitung falsch schalten.</p>`
        : `<p class="kicode" aria-label="Tastencode">${esc(code)}</p>
           <p class="panel__hint">Für ${esc(provider)} · Ziel ${esc(TARGET)}</p>
           <a class="btn" href="tel:${encodeURIComponent(code)}" data-focus-key="dial">${I('phone')}Jetzt anrufen</a>
           ${f.failed ? `<p class="blocked">Nichts geändert. Code noch einmal wählen oder den Betreiber fragen.</p>` : ''}
           <h3 class="form__title">Hat es geklappt?</h3>`,
      actions: noCode
        ? ''
        : `${O.btn({ label: 'Ja, hat geklappt', act: 'codeyes', kind: 'primary', big: true })}${O.btn({ label: 'Nein, nicht geklappt', act: 'codeno' })}`,
    });
  };

  const stopSheet = () => {
    const f = ui.sheet;
    return O.sheet({
      title: O.STOP_LABEL[f.stop],
      line: false,
      describedBy: 'stop-text',
      body: `<div id="stop-text"><ul class="consequences">
          <li>${f.stop === 'delivery' ? 'Keine neue Lieferung. Abholung läuft weiter.' : 'Keine neue Bestellung, weder Lieferung noch Abholung.'}</li>
          <li>Die KI geht ran, sagt freundlich ab und bietet eine Vorbestellung an, wenn zur Wunschzeit Betrieb ist.</li>
          <li>Angenommene Bestellungen werden trotzdem gemacht.</li>
          <li>Endet von Hand, spätestens beim Ladenschluss um 23:00.</li>
        </ul></div>`,
      actions: O.btn({ label: 'Annahmestopp setzen', act: 'stopset', kind: 'attention', big: true }),
    });
  };

  const render = () => `
    ${O.head({ title: 'KI und Annahmestopp' })}
    <main class="page">
      ${hero()}
      ${notes()}
      <div class="page__grid">
        ${kiPanel()}
        ${stopPanel()}
      </div>
    </main>
    ${ui.sheet?.kind === 'code' ? codeSheet() : ui.sheet?.kind === 'stop' ? stopSheet() : ''}`;

  const app = O.mount({
    ui,
    render,
    current: 'ki',
    acts: {
      choose({ mode, seconds, focusKey }) {
        ui.sheet = { kind: 'code', mode, seconds: seconds ? Number(seconds) : null, failed: false, back: focusKey };
        return 'sheetclose';
      },
      codeyes() {
        const { mode, seconds, back } = ui.sheet;
        st.ki = mode === 'after' ? { mode, seconds } : { mode };
        O.store.set(st);
        ui.sheet = null;
        app.toast(`KI: ${modeLabel(mode, seconds)}.`);
        return back;
      },
      codeno() {
        ui.sheet.failed = true;
        return 'codeno';
      },
      setdefault({ seconds, focusKey }) {
        // Bleibt aufgeklappt: Sonst läge der Fokus nach dem Neuzeichnen in einem zugeklappten Bereich.
        ui.openDefault = true;
        st.kiDefault = Number(seconds);
        O.store.set(st);
        app.toast(`Standard: nach ${seconds} Sekunden.`);
        return focusKey;
      },
      stopask({ stop }) {
        // Der aktive Stopp wird nicht versehentlich beendet: Aufheben ist ein eigener Knopf oben.
        if (st.stop?.kind === stop) {
          app.toast('Läuft schon. Aufheben geht oben.');
          return undefined;
        }
        ui.sheet = { kind: 'stop', stop, back: `stop-${stop}` };
        return 'sheetclose';
      },
      stopset() {
        st.stop = { kind: ui.sheet.stop, since: '19:42' };
        O.store.set(st);
        ui.sheet = null;
        app.toast(`Annahmestopp gesetzt: ${O.STOP_LABEL[st.stop.kind]}.`);
        return 'h-now';
      },
      stopclear() {
        st.stop = null;
        O.store.set(st);
        app.toast('Annahmestopp aufgehoben. Es wird wieder angenommen.');
        return 'h-now';
      },
    },
  });
})();
