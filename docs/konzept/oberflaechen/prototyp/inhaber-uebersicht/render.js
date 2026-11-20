// Prototyp K10 · Inhaber · Übersicht. Einstieg des Inhaber-Bereichs, Handy zuerst: Läuft der Betrieb, wie
// läuft der Tag, was hat die Annahme geändert, wo stelle ich etwas ein. Die eine große Sache ist der
// Zustand des Betriebs; alles andere ist ruhig. Keine Auswertungen: Es steht nur da, was das Backend kennt.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const D = window.fluvoData;
  const M = window.fluvoMenu;
  const Of = window.fluvoOffers;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['vortag', 'Vortag offen'],
    ['unvollstaendig', 'Bestellung unvollständig'],
    ['stopp', 'Annahmestopp'],
    ['kiaus', 'KI aus'],
    ['stoerung', 'KI gestört'],
    ['geschlossen', 'Geschlossen'],
    ['leer', 'Noch nichts'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  const st = O.store.get();
  if (s === 'stopp') st.stop = { kind: 'all', since: '19:30' };
  if (s === 'kiaus') st.ki = { mode: 'off' };

  const ui = { sheet: null, online: s !== 'offline' };

  const WAVE = `<svg class="wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false"><path d="M60 92 Q82 70 104 92 T148 92" fill="none" stroke="var(--brand-teal)" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="104" cy="92" r="6" fill="var(--brand-teal-dark)"/><circle cx="148" cy="92" r="6" fill="var(--brand-teal-dark)"/></svg>`;

  const closed = s === 'geschlossen';
  const hoursText = closed ? 'Geschlossen · öffnet morgen um 17:00' : 'Geöffnet bis 23:00';

  // Dringlichkeit: Störung vor Annahmestopp vor Abweichung vom Standard vor Ruhe.
  const now = () => {
    if (s === 'stoerung')
      return `<section class="now now--late" aria-labelledby="h-now">
        ${I('error', 'icon now__ic')}
        <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">KI nicht erreichbar</b><span>Das Telefon klingelt durch. Das Personal nimmt selbst an.</span></div>
      </section>`;
    if (st.stop)
      return `<section class="now now--ack" aria-labelledby="h-now">
        ${I('alert', 'icon now__ic')}
        <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">Annahmestopp: ${esc(O.STOP_LABEL[st.stop.kind])}</b><span>Seit ${esc(st.stop.since)} · endet spätestens um 23:00</span></div>
        <div class="now__actions">${O.btn({ label: 'Aufheben', act: 'stopclear', kind: 'attention', why: ui.online ? null : O.OFFLINE_WHY })}</div>
      </section>`;
    if (st.ki.mode === 'off')
      return `<section class="now" aria-labelledby="h-now">
        ${I('phone', 'icon now__ic')}
        <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">KI ist aus</b><span>Das Telefon klingelt normal, nur das Personal nimmt an. ${hoursText}.</span></div>
        <div class="now__actions"><a class="btn" href="${O.link('inhaber-ki')}">KI ansehen</a></div>
      </section>`;
    return `<section class="now now--calm" aria-labelledby="h-now">
      ${WAVE}
      <div class="now__what"><b id="h-now" tabindex="-1" data-focus-key="h-now">${closed ? 'Heute ist Feierabend.' : 'Alles im Fluss.'}</b><span>${hoursText}${closed ? '' : ` · KI ${esc(O.kiLabel(st.ki))}`}</span></div>
    </section>`;
  };

  const notes = () => {
    const n = [];
    if (!ui.online) n.push(O.offlineNote());
    if (s === 'stoerung')
      n.push(
        `<div class="note note--error" role="alert">${I('alert')}<div><b>Die KI antwortet nicht</b><span>Seit 19:31. Bestellungen übers Telefon laufen von Hand, bis sie wieder erreichbar ist.</span></div></div>`,
      );
    if (s === 'vortag')
      n.push(
        `<div class="note note--warning" role="status">${I('calendar')}<div><b>Do 15.10. ist noch nicht abgeschlossen</b><span>Der Betrieb läuft normal weiter. Nichts schließt automatisch.</span></div><div class="note__acts"><a class="btn" href="${O.link('inhaber-tagesabschluss')}?state=vortag">Do 15.10. ansehen</a></div></div>`,
      );
    // Unvollständig gespeicherte Bestellung (ADR 0041, Ergänzung 2026-11-10): Nur der Inhaber sieht den Hinweis, die
    // Annahme nicht. Nur die Nummer; der Weg führt zum Tagesabschluss, wo sie gekennzeichnet steht und beendet wird.
    if (s === 'unvollstaendig')
      n.push(
        `<div class="note note--warning" role="status">${I('note')}<div><b>Bestellung 0414 ist unvollständig gespeichert</b><span>Sie lässt sich im Tagesabschluss beenden.</span></div><div class="note__acts"><a class="btn" href="${O.link('inhaber-tagesabschluss')}?state=unvollstaendig">Tagesabschluss ansehen</a></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const today = () => {
    const leer = s === 'leer';
    const v = D.getView('normal', { acked: [], ended: {}, reasons: {}, amended: {}, minutes: {} });
    const all = leer ? [] : [...v.open, ...v.done];
    const by = (x) => all.filter((o) => o.status === x).length;
    const handed = all.filter((o) => o.status === 'delivered' || o.status === 'handed_over');
    const sum = handed.reduce((a, o) => a + o.total_cents, 0);
    return `
      <section class="panel" aria-labelledby="h-today">
        <div class="panel__head"><h2 id="h-today">Heute, Fr 16.10. ${O.gap('Lese-Route für die Tageszahlen fehlt; die Anzahlen ließen sich sonst nur aus GET /orders zählen.')}</h2></div>
        ${
          leer
            ? `<p class="panel__hint">Noch keine Bestellung heute. Neue Bestellungen erscheinen in der Annahme am Tablet.</p>`
            : `<dl class="stats">
                <div><dt>Bestellungen</dt><dd>${all.length}</dd></div>
                <div><dt>Noch offen</dt><dd>${by('received')}</dd></div>
                <div><dt>Über die KI</dt><dd>${all.filter((o) => o.channel === 'voice').length}</dd></div>
                <div><dt>Von Hand</dt><dd>${all.filter((o) => o.channel !== 'voice').length}</dd></div>
              </dl>
              <p class="sumline"><span>Summe laut Bons, geliefert oder abgeholt</span><b>${D.euro(sum)}</b></p>
              <p class="panel__hint">Summe der Bons, nicht das Geld in der Kasse.</p>`
        }
      </section>`;
  };

  // Bestell-Zeilen (Storno, geändert, nicht abgeholt, Preis von Hand) öffnen die Bestellung im Protokoll zum Lesen.
  const LOG = [
    ['19:34', 'Jana', 'Bestellung 0412 storniert: Kunde hat abgesagt', '0412'],
    ['19:12', 'Jana', 'Cola 0,33 l auf „momentan aus“ gestellt'],
    ['18:40', 'Mehmet', 'Lieferzeit Zone 2 heute 60 statt 45 Min'],
  ];
  const orderLink = (n) => {
    const base = O.link('inhaber-protokoll');
    return `${base}${base.includes('?') ? '&' : '?'}bestellung=${encodeURIComponent(n)}`;
  };
  const changes = () =>
    s === 'leer'
      ? ''
      : `
      <section class="panel" aria-labelledby="h-log">
        <div class="panel__head">
          <h2 id="h-log">Was die Annahme geändert hat ${O.gap('Ereignisse für KI und Annahmestopp sind noch nicht gebaut.')}</h2>
          <a class="btn" href="${O.link('inhaber-protokoll')}">Alles ansehen</a>
        </div>
        <ul class="setrows">${LOG.map(([t, who, what, order]) => {
          const main = `<div class="setrow__main"><b>${esc(what)}</b><span>${t} · ${esc(who)}</span></div>`;
          return order
            ? `<li><a class="setrow setrow--link" href="${orderLink(order)}">${main}${I('chevron')}</a></li>`
            : `<li class="setrow">${main}</li>`;
        }).join('')}</ul>
      </section>`;

  const TILES = () => [
    {
      page: 'inhaber-tagesabschluss',
      icon: 'calendar',
      title: 'Tagesabschluss',
      sub: s === 'vortag' ? 'Vortag noch offen' : 'am Ende des Tages',
      warn: s === 'vortag',
    },
    {
      page: 'inhaber-speisekarte',
      icon: 'book',
      title: 'Speisekarte',
      sub: `${M.items.length} Artikel · ${M.items.filter((i) => !i.available).length} momentan aus`,
    },
    {
      page: 'inhaber-angebote',
      icon: 'tag',
      title: 'Angebote',
      sub: Of ? `${Of.offers.length} Tagespreise · ${Of.offers.filter((o) => o.active).length} an` : 'Tagespreise',
    },
    { page: 'inhaber-lieferzonen', icon: 'pin', title: 'Lieferzonen', sub: `${M.zones.length} Zonen · Abholung ${M.settings.pickupDefault} Min` },
    { page: 'inhaber-oeffnungszeiten', icon: 'clock', title: 'Öffnungszeiten', sub: 'heute 17:00 bis 23:00' },
    { page: 'inhaber-mitarbeiter', icon: 'users', title: 'Mitarbeiter und Geräte', sub: '3 Personen · 2 Geräte' },
    {
      page: 'inhaber-ki',
      icon: 'phone',
      title: 'KI und Annahmestopp',
      sub: st.stop ? `Stopp: ${O.STOP_LABEL[st.stop.kind]}` : `KI ${O.kiLabel(st.ki)}`,
      warn: Boolean(st.stop) || st.ki.mode === 'off',
    },
    { page: 'inhaber-protokoll', icon: 'log', title: 'Protokoll', sub: 'wer was wann geändert hat' },
    { page: 'inhaber-kundendaten', icon: 'shield', title: 'Kundendaten', sub: 'Auskunft, Löschung, Löschfristen' },
  ];
  const areas = () => `
    <section class="panel" aria-labelledby="h-areas">
      <h2 id="h-areas">Einstellen</h2>
      <div class="tiles">${TILES()
        .map(
          (t) => `<a class="tile" href="${O.link(t.page)}">
            ${I(t.icon)}
            <span class="tile__text"><b>${esc(t.title)}</b><span${t.warn ? ' class="is-warn"' : ''}>${esc(t.sub)}</span></span>
            ${I('chevron')}
          </a>`,
        )
        .join('')}</div>
    </section>`;

  const render = () => `
    ${O.head({ title: 'Übersicht', back: false })}
    <main class="page">
      ${now()}
      ${notes()}
      <div class="page__grid page__grid--home">
        ${today()}
        ${areas()}
        ${changes()}
      </div>
    </main>`;

  const app = O.mount({
    ui,
    render,
    current: 'uebersicht',
    acts: {
      stopclear() {
        st.stop = null;
        O.store.set(st);
        app.toast('Annahmestopp aufgehoben. Es wird wieder angenommen.');
        // Der Knopf verschwindet mit dem Stopp; der Fokus bleibt an derselben Stelle der Seite.
        return 'h-now';
      },
    },
  });
})();
