// Prototyp K10 · Inhaber · Mitarbeiter und Geräte (ADR 0025, ADR 0026). Personen anlegen, PIN neu setzen,
// deaktivieren (nie löschen), Geräte einrichten und widerrufen. Der Inhaber selbst lässt sich hier weder
// deaktivieren noch mit neuem Code versehen: Das läuft über den Betreiber. Schreib-Routen stehen
// (POST /users, /users/:id/pin, /users/:id/deactivate, /devices, /devices/:id/revoke), Listen fehlen.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['neu', 'Person neu'],
    ['pin', 'PIN setzen'],
    ['deaktivieren', 'Deaktivieren'],
    ['geraet', 'Gerät einrichten'],
    ['sperren', 'Gerät sperren'],
    ['offline', 'Offline'],
    ['zugriff', 'Betreiber-Zugriff · Seite gesperrt'],
  ];
  const s = O.preset ?? 'normal';
  // Betreiber-Zugriff (ADR 0075, Entwurf): Personen, PIN und Geräte bleiben gesperrt, die Seite ist nur lesbar. Der
  // Grund steht einmal unter dem Seitentitel; jeder Knopf verweist darauf.
  const access = window.fluvoAccess;
  const PAGE_LOCK = 'page-lock';

  const people = [
    { id: 'u1', name: 'Sven', role: 'owner', active: true, hasPin: true },
    { id: 'u2', name: 'Jana', role: 'annahme', active: true, hasPin: true },
    { id: 'u3', name: 'Mehmet', role: 'annahme', active: true, hasPin: true },
    { id: 'u4', name: 'Lea', role: 'annahme', active: false, hasPin: true },
  ];
  const devices = [
    { id: 'd1', kind: 'annahme_tablet', label: 'Tablet Tresen', since: '02.10.2026', revoked: false },
    { id: 'd2', kind: 'owner_phone', label: 'Handy Sven', since: '02.10.2026', revoked: false },
    { id: 'd3', kind: 'annahme_tablet', label: 'Theke alt', since: '20.09.2026', revoked: true },
  ];
  const KIND = { annahme_tablet: 'Annahme-Tablet', owner_phone: 'Inhaber-Handy' };
  const ROLE = { owner: 'Inhaber', annahme: 'Annahme' };
  const PIN_MIN = 4;
  const PIN_MAX = 6;

  const ui = { sheet: null, online: s !== 'offline' };
  const why = () => (access.on ? access.WHY : ui.online ? null : O.OFFLINE_WHY);
  const btn = (o) => O.btn(access.on && o.why ? { ...o, describedBy: PAGE_LOCK } : o);

  const openPin = (id, back) => {
    ui.sheet = { kind: 'pin', id, back, pin: '', error: null };
  };
  if (s === 'neu') ui.sheet = { kind: 'newperson', back: 'newperson', name: '', errors: {} };
  if (s === 'pin') openPin('u2', 'pin-u2');
  if (s === 'deaktivieren') ui.sheet = { kind: 'deactivate', id: 'u3', back: 'off-u3' };
  if (s === 'geraet') ui.sheet = { kind: 'newdevice', back: 'newdevice', dkind: 'annahme_tablet', label: '', code: null, errors: {} };
  if (s === 'sperren') ui.sheet = { kind: 'revoke', id: 'd1', back: 'rev-d1' };

  const person = (p) => {
    const owner = p.role === 'owner';
    const acts = owner
      ? ''
      : p.active
        ? `${btn({ label: 'PIN neu', act: 'pin', data: { id: p.id }, key: `pin-${p.id}`, why: why(), popup: true, srLabel: p.name })}${btn({ label: 'Deaktivieren', act: 'off', data: { id: p.id }, key: `off-${p.id}`, why: why(), popup: true, srLabel: p.name })}`
        : btn({ label: 'Wieder aktivieren', act: 'on', data: { id: p.id }, key: `on-${p.id}`, why: why(), srLabel: p.name });
    return `<li class="setrow setrow--icon${p.active ? '' : ' setrow--off'}">
      <span class="setrow__ic">${I(p.active ? 'user' : 'close')}</span>
      <div class="setrow__main">
        <b>${esc(p.name)}</b>
        <span>${ROLE[p.role]} · ${p.active ? (p.hasPin ? 'PIN gesetzt' : '<span class="is-warn">keine PIN</span>') : 'Deaktiviert'}</span>
      </div>
      ${acts ? `<div class="setrow__acts">${acts}</div>` : ''}
    </li>`;
  };

  const peoplePanel = () => `
    <section class="panel" aria-labelledby="h-people">
      <div class="panel__head">
        <h2 id="h-people">Personen ${O.gap('Liste aller Personen fehlt (POST /auth/people zeigt nur aktive fürs Gerät); Wieder-Aktivieren fehlt ganz.')}</h2>
        ${btn({ label: 'Person anlegen', act: 'newperson', icon: 'plus', why: why(), popup: true })}
      </div>
      <ul class="setrows">${people.map(person).join('')}</ul>
    </section>`;

  const device = (d) => `<li class="setrow setrow--icon${d.revoked ? ' setrow--off' : ''}">
      <span class="setrow__ic">${I(d.kind === 'owner_phone' ? 'mobile' : 'tablet')}</span>
      <div class="setrow__main">
        <b>${esc(d.label)}</b>
        <span>${KIND[d.kind]}${d.revoked ? ' · <span class="is-error">Gesperrt</span>' : ''}</span>
      </div>
      ${d.revoked ? '' : `<div class="setrow__acts">${btn({ label: 'Sperren', act: 'revoke', data: { id: d.id }, key: `rev-${d.id}`, why: why(), popup: true, srLabel: d.label })}</div>`}
    </li>`;

  const devicesPanel = () => `
    <section class="panel" aria-labelledby="h-devices">
      <div class="panel__head">
        <h2 id="h-devices">Geräte ${O.gap('Geräte-Liste fehlt; wie das Token vom Server aufs neue Gerät kommt, ist noch ungeklärt.')}</h2>
        ${btn({ label: 'Gerät einrichten', act: 'newdevice', icon: 'plus', why: why(), popup: true })}
      </div>
      <ul class="setrows">${devices.map(device).join('')}</ul>
    </section>`;

  const pinSheet = () => {
    const f = ui.sheet;
    const p = people.find((x) => x.id === f.id);
    return O.sheet({
      title: `Neue PIN für ${p?.name ?? 'die neue Person'}`,
      line: false,
      sub: `${PIN_MIN} bis ${PIN_MAX} Ziffern. Wird danach nie wieder angezeigt.`,
      body: `
        <div class="dots" role="img" aria-label="${f.pin.length} von höchstens ${PIN_MAX} Ziffern">${Array.from({ length: PIN_MAX }, (_, n) => `<span class="dot${n < f.pin.length ? ' dot--on' : ''}"></span>`).join('')}</div>
        ${f.error ? `<p class="blocked" role="alert">${esc(f.error)}</p>` : ''}
        <div class="keys">
          ${['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => `<button type="button" class="btn" data-act="key" data-k="${k}" data-focus-key="k${k}">${k}</button>`).join('')}
          <button type="button" class="btn key--word" data-act="keydel" data-focus-key="keydel">Löschen</button>
          <button type="button" class="btn" data-act="key" data-k="0" data-focus-key="k0">0</button>
          <button type="button" class="btn btn--primary key--word" data-act="pinsave" data-focus-key="pinsave"${why() ? ` aria-disabled="true" data-why="${esc(why())}"` : ''}>Setzen</button>
        </div>`,
    });
  };

  const newPersonSheet = () => {
    const f = ui.sheet;
    return O.sheet({
      title: 'Person anlegen',
      sub: 'Arbeitet in der Annahme.',
      body: O.field({ id: 'p-name', bind: 'name', label: 'Name', value: f.name, error: f.errors.name, maxlength: 100 }),
      actions: btn({ label: 'Weiter zur PIN', act: 'personsave', kind: 'primary', big: true, why: why() }),
    });
  };

  const deactivateSheet = () => {
    const p = people.find((x) => x.id === ui.sheet.id);
    return O.sheet({
      title: `${p.name} deaktivieren?`,
      line: false,
      body: `<ul class="consequences"><li>${esc(p.name)} kann sich nicht mehr anmelden.</li><li>Eine laufende Anmeldung endet.</li><li>Der Verlauf aller Bestellungen bleibt erhalten, gelöscht wird nichts.</li></ul>`,
      actions: btn({ label: 'Deaktivieren', act: 'offyes', kind: 'primary', big: true, why: why() }),
    });
  };

  const newDeviceSheet = () => {
    const f = ui.sheet;
    if (f.code)
      return O.sheet({
        title: 'Code fürs neue Gerät',
        line: false,
        sub: 'Nur jetzt sichtbar.',
        body: `<p class="kicode" aria-label="Einrichtungs-Code">${esc(f.code)}</p>
          <p class="panel__hint">${O.gap('Die Seite am neuen Gerät, auf der man den Code eingibt, gibt es noch nicht. Heute richtet der Betreiber Geräte ein.')} Am neuen Gerät flovu öffnen und den Code eingeben.</p>`,
        actions: btn({ label: 'Fertig', act: 'devicedone', kind: 'primary', big: true }),
      });
    return O.sheet({
      title: 'Gerät einrichten',
      body: `
        <div class="sheet__group">
          <h3 id="d-kind">Was für ein Gerät?</h3>
          <div class="chips" role="group" aria-labelledby="d-kind">${Object.entries(KIND)
            .map(([k, l]) => O.pick({ label: l, act: 'dkind', data: { key: k }, key: `dk-${k}`, on: f.dkind === k }))
            .join('')}</div>
        </div>
        ${O.field({ id: 'd-label', bind: 'label', label: 'Name des Geräts', opt: true, value: f.label, hint: 'Zum Beispiel „Tablet Tresen“', maxlength: 100 })}`,
      actions: btn({ label: 'Code erzeugen', act: 'devicesave', kind: 'primary', big: true, why: why() }),
    });
  };

  const revokeSheet = () => {
    const d = devices.find((x) => x.id === ui.sheet.id);
    return O.sheet({
      title: `${d.label} sperren?`,
      line: false,
      body: `<ul class="consequences"><li>Auf diesem Gerät kann sich niemand mehr anmelden.</li><li>Eine laufende Anmeldung endet.</li><li>Sperren lässt sich nicht zurücknehmen. Soll es wieder laufen, richtest du es neu ein.</li></ul>`,
      actions: btn({ label: 'Gerät sperren', act: 'revokeyes', kind: 'primary', big: true, why: why() }),
    });
  };

  const SHEETS = { pin: pinSheet, newperson: newPersonSheet, deactivate: deactivateSheet, newdevice: newDeviceSheet, revoke: revokeSheet };

  // Im Zugriff ist keine Person des Restaurants angemeldet: Der Kopf nennt nur das Restaurant.
  const head = () => {
    const html = O.head({ title: 'Mitarbeiter und Geräte' });
    return access.on ? html.replace(' · Inhaber Sven', '') : html;
  };
  const lockNote = () =>
    access.on
      ? `<div class="notes"><div class="note note--info">${I('info')}<div><b id="${PAGE_LOCK}">${access.WHY}</b><span>Personen und Geräte kannst du ansehen, aber nicht ändern.</span></div></div></div>`
      : '';

  const render = () => `
    ${access.banner({ page: true })}
    ${head()}
    <main class="page">
      ${lockNote()}
      ${ui.online ? '' : `<div class="notes">${O.offlineNote()}</div>`}
      <div class="page__grid">
        ${peoplePanel()}
        ${devicesPanel()}
      </div>
    </main>
    ${ui.sheet ? SHEETS[ui.sheet.kind]() : ''}`;

  const app = O.mount({
    ui,
    render,
    onInput(key, value) {
      if (ui.sheet) ui.sheet[key] = value;
    },
    acts: {
      newperson() {
        ui.sheet = { kind: 'newperson', back: 'newperson', name: '', errors: {} };
        return 'p-name';
      },
      personsave() {
        const f = ui.sheet;
        if (!f.name.trim()) {
          f.errors = { name: 'Bitte einen Namen eingeben.' };
          return 'p-name';
        }
        const id = `u${Date.now()}`;
        people.push({ id, name: f.name.trim(), role: 'annahme', active: true, hasPin: false });
        openPin(id, `pin-${id}`);
        return 'k1';
      },
      pin({ id, focusKey }) {
        openPin(id, focusKey);
        return 'k1';
      },
      key({ k, focusKey }) {
        const f = ui.sheet;
        if (f.pin.length < PIN_MAX) f.pin += k;
        f.error = null;
        app.say(`${f.pin.length} Ziffern`);
        return focusKey;
      },
      keydel() {
        ui.sheet.pin = ui.sheet.pin.slice(0, -1);
        app.say(`${ui.sheet.pin.length} Ziffern`);
        return 'keydel';
      },
      pinsave() {
        const f = ui.sheet;
        if (f.pin.length < PIN_MIN) {
          f.error = `Mindestens ${PIN_MIN} Ziffern.`;
          return 'k1';
        }
        const p = people.find((x) => x.id === f.id);
        p.hasPin = true;
        const back = f.back;
        ui.sheet = null;
        app.toast(`PIN für ${p.name} gesetzt.`);
        return back;
      },
      off({ id, focusKey }) {
        ui.sheet = { kind: 'deactivate', id, back: focusKey };
        return 'sheetclose';
      },
      offyes() {
        const p = people.find((x) => x.id === ui.sheet.id);
        p.active = false;
        ui.sheet = null;
        app.toast(`${p.name} ist deaktiviert.`);
        return `on-${p.id}`;
      },
      on({ id }) {
        const p = people.find((x) => x.id === id);
        p.active = true;
        app.toast(`${p.name} ist wieder aktiv.`);
        return `pin-${p.id}`;
      },
      newdevice() {
        ui.sheet = { kind: 'newdevice', back: 'newdevice', dkind: 'annahme_tablet', label: '', code: null, errors: {} };
        return 'dk-annahme_tablet';
      },
      dkind({ key, focusKey }) {
        ui.sheet.dkind = key;
        return focusKey;
      },
      devicesave() {
        const f = ui.sheet;
        // Erfunden und erkennbar unecht: Im Produkt kommt das Token vom Server, nur einmal im Klartext.
        f.code = 'BEISPIEL-7K2Q-9XMD';
        devices.push({ id: `d${Date.now()}`, kind: f.dkind, label: f.label.trim() || KIND[f.dkind], since: '16.10.2026', revoked: false });
        return 'devicedone';
      },
      devicedone() {
        ui.sheet = null;
        app.toast('Gerät eingerichtet.');
        return 'newdevice';
      },
      revoke({ id, focusKey }) {
        ui.sheet = { kind: 'revoke', id, back: focusKey };
        return 'sheetclose';
      },
      revokeyes() {
        const d = devices.find((x) => x.id === ui.sheet.id);
        d.revoked = true;
        ui.sheet = null;
        app.toast(`${d.label} ist gesperrt.`);
        return 'newdevice';
      },
    },
  });
})();
