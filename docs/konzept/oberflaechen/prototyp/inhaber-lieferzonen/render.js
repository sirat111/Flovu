// Prototyp K10 · Inhaber · Lieferzonen (FA-17, ADR 0053). Eine Zone ist ein benannter Ortsteil mit genau einer PLZ
// und eigener Lieferzeit, Gebühr und Mindestbestellwert. Zwei Zonen dürfen dieselbe PLZ haben, der Name unterscheidet
// sie; ist eine Zone die einzige ihrer PLZ, gilt sie für die ganze PLZ. Der Name ist im Restaurant eindeutig. Dazu der
// Abhol-Zeitwert. Der Server ordnet eine Adresse zu, die KI rät nie. Inhaber-Änderungen sind dauerhaft; die Annahme
// ändert Zeiten nur für heute.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const M = window.fluvoMenu;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['heute', 'Tagesänderung'],
    ['unvollstaendig', 'Werte fehlen'],
    ['ohneplz', 'PLZ fehlt'],
    ['bearbeiten', 'Bearbeiten'],
    ['doppelt', 'Doppelter Name'],
    ['geteilt', 'PLZ schon belegt'],
    ['neu', 'Neue Zone'],
    ['ohnestrassen', 'Straßen fehlen'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  // Orte und PLZ erfunden (999xx gibt es nicht). „Beispielstadt“ hat zwei Zonen auf derselben PLZ, „Musterdorf“ steht
  // allein auf seiner und gilt für die ganze PLZ.
  const zones = [
    { id: 'z1', name: 'Beispielstadt/Mitte', postal_code: '99901', minutes: 30, fee: 200, min: 1500 },
    { id: 'z2', name: 'Beispielstadt/Nord', postal_code: '99901', minutes: 45, fee: 300, min: 2000 },
    { id: 'z3', name: 'Musterdorf', postal_code: '99902', minutes: 45, fee: 300, min: 2000 },
  ];
  if (s === 'unvollstaendig' || s === 'bearbeiten' || s === 'doppelt')
    zones.push({ id: 'z4', name: 'Fernhausen', postal_code: '99905', minutes: null, fee: null, min: 3000 });
  // Altbestand vor dem neuen Modell: Eine Zone mit mehreren Orten hat keine PLZ übernommen.
  if (s === 'ohneplz') zones.push({ id: 'z4', name: 'Probehausen', postal_code: null, minutes: 45, fee: 300, min: 2000 });
  // PLZ, für die die gemeinsame Straßenliste schon Straßen hat (ADR 0029). Der Server meldet je Zone nur ja/nein,
  // nie die Straßen. Eine neu angelegte Zone auf einer anderen PLZ bekommt den Hinweis sofort.
  const streetPlz = new Set(s === 'ohnestrassen' ? ['99901'] : ['99901', '99902', '99905']);

  const ui = {
    sheet: null,
    online: s !== 'offline',
    empty: s === 'leer',
    pickup: M.settings.pickupDefault,
    // Tagesänderung der Annahme: gilt bis zur Tagesgrenze, der Dauerwert bleibt unberührt.
    override: s === 'heute' ? { z2: 60 } : {},
    pickupOverride: s === 'heute' ? 40 : null,
  };
  const why = () => (ui.online ? null : O.OFFLINE_WHY);
  const ml = M.minutesLabel;
  const grid = (step, max) => {
    const out = [];
    for (let m = step; m <= max; m += step) out.push(m);
    return out;
  };
  const deliveryGrid = () => grid(M.settings.deliveryStep, M.settings.deliveryMax);
  const pickupGrid = () => grid(M.settings.pickupStep, M.settings.pickupMax);

  // Der Server vergleicht Namen und PLZ normalisiert; hier dieselbe Regel in kurz.
  const nameKey = (n) => n.trim().toLocaleLowerCase('de-DE');
  const plzKey = (p) => (p ?? '').replace(/\s+/g, '');
  const missing = (z) => [z.minutes === null && 'minutes', z.fee === null && 'fee', z.min === null && 'min'].filter(Boolean);
  const neighbours = (z) => zones.filter((x) => x.id !== z.id && z.postal_code !== null && plzKey(x.postal_code) === plzKey(z.postal_code));
  const noStreets = (z) => z.postal_code !== null && !streetPlz.has(plzKey(z.postal_code));

  const openZone = (id, back, extra = {}) => {
    const z = id ? zones.find((x) => x.id === id) : null;
    ui.sheet = {
      kind: 'zone',
      id,
      back,
      title: z?.name ?? 'Neue Zone',
      name: z?.name ?? '',
      plz: z?.postal_code ?? '',
      minutes: z?.minutes ?? null,
      fee: O.euroInput(z?.fee),
      min: O.euroInput(z?.min),
      errors: {},
      ...extra,
    };
  };
  if (s === 'bearbeiten') openZone('z4', 'zone-z4');
  if (s === 'doppelt')
    openZone('z4', 'zone-z4', {
      name: 'Beispielstadt/Nord',
      errors: { name: 'Beispielstadt/Nord gibt es schon. Jede Zone braucht einen eigenen Namen.' },
    });
  if (s === 'neu') openZone(null, 'newzone');
  if (s === 'geteilt') openZone(null, 'newzone', { name: 'Musterdorf/Süd', plz: '99902' });

  const notes = () => {
    const n = [];
    if (!ui.online) n.push(O.offlineNote());
    for (const [id, m] of Object.entries(ui.override)) {
      const z = zones.find((x) => x.id === id);
      if (z)
        n.push(
          `<div class="note note--info" role="status">${I('clock')}<div><b>${esc(z.name)} heute ${ml(m)} statt ${ml(z.minutes)}</b><span>Von der Annahme, gilt bis 04:00.</span></div><div class="note__acts">${O.btn({ label: 'Zurücksetzen', act: 'clearov', data: { id }, key: `clearov-${id}`, why: why(), srLabel: z.name })}</div></div>`,
        );
    }
    if (ui.pickupOverride)
      n.push(
        `<div class="note note--info" role="status">${I('clock')}<div><b>Abholung heute ${ml(ui.pickupOverride)} statt ${ml(ui.pickup)}</b><span>Von der Annahme, gilt bis 04:00.</span></div><div class="note__acts">${O.btn({ label: 'Zurücksetzen', act: 'clearpickup', why: why() })}</div></div>`,
      );
    for (const z of zones) {
      const miss = missing(z);
      if (miss.includes('fee') || miss.includes('min'))
        n.push(
          `<div class="note note--warning" role="status">${I('alert')}<div><b>${esc(z.name)}: ${miss.includes('fee') ? 'Liefergebühr' : 'Mindestbestellwert'} fehlt</b><span>Die KI und die Annahme können dorthin nicht liefern.</span></div></div>`,
        );
      if (z.postal_code === null)
        n.push(
          `<div class="note note--warning" role="status">${I('alert')}<div><b>${esc(z.name)}: PLZ fehlt</b><span>Die KI und die Annahme können dorthin nicht liefern. Bitte die PLZ eintragen.</span></div></div>`,
        );
    }
    // Fehlende Straßen sperren nichts: Die Annahme tippt die Adresse frei. Der Inhaber kann es nicht beheben, deshalb
    // neutral und ohne Knopf; ein Hinweis je PLZ, auch wenn sich mehrere Zonen die PLZ teilen.
    const byPlz = new Map();
    for (const z of zones.filter(noStreets)) {
      const key = plzKey(z.postal_code);
      byPlz.set(key, [...(byPlz.get(key) ?? []), z]);
    }
    for (const group of byPlz.values())
      n.push(
        `<div class="note note--info" role="status">${I('pin')}<div><b>${esc(group.map((z) => z.name).join(', '))}: noch keine Straßenvorschläge</b><span>Adressen lassen sich trotzdem eintippen. Die Straßen für PLZ&nbsp;${esc(group[0].postal_code)} ergänzt flovu, du musst nichts tun.</span></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const value = (label, text, warn) =>
    `<div><dt>${label}</dt><dd${warn ? ' class="is-warn"' : ''}>${warn ? I('alert') : ''}${esc(text)}</dd></div>`;

  // Wo die Zone gilt: die PLZ, dazu ob sie die ganze PLZ hat oder sie mit anderen teilt.
  const where = (z) => {
    if (z.postal_code === null) return '<span class="is-error">PLZ fehlt</span>';
    const others = neighbours(z);
    return `<span>PLZ ${esc(z.postal_code)} · ${others.length ? `geteilt mit ${esc(others.map((x) => x.name).join(', '))}` : 'ganze PLZ'}${noStreets(z) ? ' · noch ohne Straßenvorschläge' : ''}</span>`;
  };

  // Karte je Zone: die drei Werte groß. Fehlt ein Wert, steht das Wort da, nicht nur die Farbe.
  const zoneRow = (z) => {
    const ov = ui.override[z.id];
    return `<li class="zcard">
      <div class="zcard__head">
        <b>${esc(z.name)}</b>
        ${O.btn({ label: 'Bearbeiten', act: 'edit', data: { id: z.id }, key: `zone-${z.id}`, popup: true, srLabel: z.name })}
      </div>
      <dl class="zcard__vals">
        ${value('Lieferzeit', z.minutes === null ? 'fehlt' : ov ? `heute ${ml(ov)}` : ml(z.minutes), z.minutes === null)}
        ${value('Gebühr', z.fee === null ? 'fehlt' : M.euro(z.fee), z.fee === null)}
        ${value('Mindestwert', z.min === null ? 'fehlt' : M.euro(z.min), z.min === null)}
      </dl>
      <p class="zcard__where">${I('pin')}${where(z)}</p>
    </li>`;
  };

  const zonesPanel = () => `
    <section class="panel" aria-labelledby="h-zones">
      <div class="panel__head">
        <h2 id="h-zones">Lieferzonen</h2>
        ${O.btn({ label: 'Neue Zone', act: 'newzone', icon: 'plus', why: why(), popup: true })}
      </div>
      ${
        ui.empty
          ? '<p class="panel__hint">Noch keine Zone. Ohne Zone keine Lieferung, Abholung läuft.</p>'
          : `<ul class="zcards">${zones.map(zoneRow).join('')}</ul>`
      }
    </section>`;

  const pickupPanel = () => `
    <section class="panel" aria-labelledby="h-pickup">
      <div class="panel__head"><h2 id="h-pickup">Abholung</h2></div>
      <p class="sumline"><span>KI und Annahme sagen</span><b>in ca. ${ml(ui.pickup)}</b></p>
      <div class="chips" role="group" aria-label="Abhol-Zeit">${pickupGrid()
        .map((m) => O.pick({ label: ml(m), act: 'pickup', data: { min: m }, key: `pickup-${m}`, on: ui.pickup === m, why: why() }))
        .join('')}</div>
    </section>`;

  // Liegt auf der eingegebenen PLZ schon eine andere aktive Zone, sagt das Blatt die Folge, bevor gespeichert wird.
  const sharedNote = (f) => {
    const plz = plzKey(f.plz.trim());
    if (!plz) return null;
    const others = zones.filter((z) => z.id !== f.id && plzKey(z.postal_code) === plz);
    if (others.length === 0) return null;
    const own = f.id ? zones.find((z) => z.id === f.id) : null;
    const joins = !own || plzKey(own.postal_code) !== plz;
    if (joins && others.length === 1)
      return `Auf PLZ ${f.plz.trim()} liegt schon Zone ${others[0].name}. Danach gilt keine der beiden mehr für die ganze PLZ – Adressen werden über den Namen zugeordnet.`;
    return `Auf PLZ ${f.plz.trim()} liegen auch ${others.map((z) => z.name).join(', ')}. Adressen werden über den Namen zugeordnet.`;
  };

  const zoneSheet = () => {
    const f = ui.sheet;
    if (f.remove) {
      return O.sheet({
        title: `${f.title} entfernen?`,
        line: false,
        body: `<ul class="consequences"><li>Adressen dieser Zone liegen dann in keiner Zone mehr. Bleibt auf ihrer PLZ genau eine andere Zone, gilt diese für die ganze PLZ.</li><li>Die KI übergibt solche Anrufe an die Annahme.</li><li>Angenommene Bestellungen behalten ihre Werte.</li></ul>`,
        actions: O.btn({ label: 'Zone entfernen', act: 'removeyes', kind: 'primary', big: true }),
      });
    }
    return O.sheet({
      title: f.title,
      sub: 'Gilt ab dem nächsten Anruf.',
      body: `
        ${O.field({ id: 'z-name', bind: 'name', label: 'Name', value: f.name, error: f.errors.name, maxlength: 100, hint: 'So wählt die Annahme die Zone, zum Beispiel Musterstadt/Nord.' })}
        ${O.field({ id: 'z-plz', bind: 'plz', label: 'PLZ', value: f.plz, inputmode: 'numeric', maxlength: 20, error: f.errors.plz, hint: 'Teilen sich Zonen eine PLZ, unterscheidet sie der Name. Allein gilt eine Zone für die ganze PLZ.', describedBy: sharedNote(f) ? 'z-plz-shared' : null })}
        ${sharedNote(f) ? `<p class="panel__hint" id="z-plz-shared">${esc(sharedNote(f))}</p>` : ''}
        <div class="sheet__group">
          <h3 id="z-time">Lieferzeit</h3>
          <div class="chips" role="group" aria-labelledby="z-time">${deliveryGrid()
            .map((m) => O.pick({ label: ml(m), act: 'zmin', data: { min: m }, key: `zmin-${m}`, on: f.minutes === m }))
            .join('')}</div>
          ${f.minutes === null ? '<p class="panel__hint">Ohne Lieferzeit sagt die KI „ca. eine Stunde“.</p>' : ''}
        </div>
        <div class="sheet__row">
          ${O.field({ id: 'z-fee', bind: 'fee', label: 'Liefergebühr in €', value: f.fee, inputmode: 'decimal', error: f.errors.fee })}
          ${O.field({ id: 'z-min', bind: 'min', label: 'Mindestbestellwert in €', value: f.min, inputmode: 'decimal', error: f.errors.min, hint: 'Warenwert ohne Gebühr' })}
        </div>
        ${f.id ? `<div class="sheet__group">${O.btn({ label: 'Zone entfernen', act: 'removeask', why: why(), popup: true })}</div>` : ''}`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: f.id ? 'Speichern' : 'Anlegen', act: 'zsave', kind: 'primary', big: true, why: why() })}`,
    });
  };

  const render = () => `
    ${O.head({ title: 'Lieferzonen' })}
    <main class="page">
      ${notes()}
      <div class="page__grid page__grid--zones">
        ${zonesPanel()}
        ${pickupPanel()}
      </div>
    </main>
    ${ui.sheet?.kind === 'zone' ? zoneSheet() : ''}`;

  const app = O.mount({
    ui,
    render,
    onInput(key, value) {
      if (ui.sheet) ui.sheet[key] = value;
    },
    acts: {
      edit({ id, focusKey }) {
        openZone(id, focusKey);
        return 'sheetclose';
      },
      newzone() {
        openZone(null, 'newzone');
        return 'z-name';
      },
      zmin({ min, focusKey }) {
        ui.sheet.minutes = ui.sheet.minutes === Number(min) ? null : Number(min);
        return focusKey;
      },
      removeask() {
        ui.sheet.remove = true;
        return 'sheetclose';
      },
      removeyes() {
        const f = ui.sheet;
        zones.splice(zones.findIndex((z) => z.id === f.id), 1);
        ui.sheet = null;
        app.toast(`${f.title} entfernt.`);
        return 'newzone';
      },
      zsave() {
        const f = ui.sheet;
        const errors = {};
        const name = f.name.trim();
        const plz = f.plz.trim();
        if (!name) errors.name = 'Bitte einen Namen eingeben.';
        else {
          const twin = zones.find((z) => z.id !== f.id && nameKey(z.name) === nameKey(name));
          if (twin) errors.name = `${twin.name} gibt es schon. Jede Zone braucht einen eigenen Namen.`;
        }
        if (!plz) errors.plz = 'Bitte eine PLZ eingeben.';
        const fee = f.fee.trim() ? O.cents(f.fee) : null;
        const min = f.min.trim() ? O.cents(f.min) : null;
        if (fee === null) errors.fee = 'Bitte die Liefergebühr eingeben, zum Beispiel 2,50.';
        if (min === null) errors.min = 'Bitte den Mindestbestellwert eingeben, zum Beispiel 15,00.';
        f.errors = errors;
        if (Object.keys(errors).length)
          return errors.name ? 'z-name' : errors.plz ? 'z-plz' : errors.fee ? 'z-fee' : 'z-min';
        const next = { name, postal_code: plz, minutes: f.minutes, fee, min };
        let id = f.id;
        if (id) Object.assign(zones.find((z) => z.id === id), next);
        else {
          id = `z${Date.now()}`;
          zones.push({ id, ...next });
        }
        ui.sheet = null;
        app.toast(`${next.name} gespeichert. Gilt ab dem nächsten Anruf.`);
        return `zone-${id}`;
      },
      pickup({ min, focusKey }) {
        ui.pickup = Number(min);
        app.toast(`Abholung: ca. ${ml(ui.pickup)}. Gilt ab dem nächsten Anruf.`);
        return focusKey;
      },
      clearov({ id }) {
        delete ui.override[id];
        app.toast('Tagesänderung zurückgesetzt.');
        return 'newzone';
      },
      clearpickup() {
        ui.pickupOverride = null;
        app.toast('Tagesänderung zurückgesetzt.');
        return 'newzone';
      },
    },
  });
})();
