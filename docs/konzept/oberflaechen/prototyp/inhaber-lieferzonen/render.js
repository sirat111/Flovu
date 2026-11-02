// Prototyp K10 · Inhaber · Lieferzonen (FA-17). Je Zone Lieferzeit, Gebühr und Mindestbestellwert plus eine
// Liste aus PLZ und Ortsteil; dazu der Abhol-Zeitwert und die Zeitraster. Der Server ordnet eine Adresse über
// diese Liste zu, die KI rät nie. Inhaber-Änderungen sind dauerhaft; die Annahme ändert Zeiten nur für heute.
// Formen nach delivery-zone.ts; die Pflege fehlt im Backend noch ganz (Q47).
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const M = window.fluvoMenu;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['heute', 'Tagesänderung'],
    ['unvollstaendig', 'Werte fehlen'],
    ['bearbeiten', 'Bearbeiten'],
    ['doppelt', 'Doppelter Ort'],
    ['neu', 'Neue Zone'],
    ['raster', 'Zeitraster'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  const zones = M.zones.map((z) => ({ ...z, areas: z.areas.map(([postal_code, district]) => ({ postal_code, district })) }));
  if (s === 'unvollstaendig' || s === 'bearbeiten' || s === 'doppelt')
    zones.push({ id: 'z3', name: 'Zone 3', minutes: null, fee: null, min: 3000, areas: [{ postal_code: '99905', district: 'Fernhausen' }] });

  const ui = {
    sheet: null,
    online: s !== 'offline',
    empty: s === 'leer',
    pickup: M.settings.pickupDefault,
    raster: { dStep: M.settings.deliveryStep, dMax: M.settings.deliveryMax, pStep: M.settings.pickupStep, pMax: M.settings.pickupMax },
    // Tagesänderung der Annahme: gilt bis zur Tagesgrenze, der Dauerwert bleibt unberührt.
    override: s === 'heute' ? { z2: 60 } : {},
    pickupOverride: s === 'heute' ? 40 : null,
  };
  const why = () => (ui.online ? null : O.OFFLINE_WHY);
  const ml = M.minutesLabel;
  const deliveryGrid = () => {
    const out = [];
    for (let m = ui.raster.dStep; m <= ui.raster.dMax; m += ui.raster.dStep) out.push(m);
    return out;
  };
  const pickupGrid = () => {
    const out = [];
    for (let m = ui.raster.pStep; m <= ui.raster.pMax; m += ui.raster.pStep) out.push(m);
    return out;
  };

  const missing = (z) => [z.minutes === null && 'minutes', z.fee === null && 'fee', z.min === null && 'min'].filter(Boolean);
  const areaNames = (z) => z.areas.map((a) => a.district ?? a.postal_code).join(' · ');

  const openZone = (id, back, extra = {}) => {
    const z = id ? zones.find((x) => x.id === id) : null;
    ui.sheet = {
      kind: 'zone',
      id,
      back,
      name: z?.name ?? `Zone ${zones.length + 1}`,
      minutes: z?.minutes ?? null,
      fee: O.euroInput(z?.fee),
      min: O.euroInput(z?.min),
      areas: z ? z.areas.map((a) => ({ ...a })) : [],
      plz: '',
      district: '',
      errors: {},
      ...extra,
    };
  };
  if (s === 'bearbeiten') openZone('z3', 'zone-z3');
  if (s === 'doppelt')
    openZone('z3', 'zone-z3', {
      plz: '99902',
      district: 'Musterdorf',
      errors: { area: '99902 Musterdorf gehört schon zu Zone 2. Ein Ort darf nur zu einer Zone gehören.' },
    });
  if (s === 'neu') openZone(null, 'newzone');
  if (s === 'raster') ui.sheet = { kind: 'raster', back: 'raster', ...ui.raster };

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
          `<div class="note note--warning" role="status">${I('alert')}<div><b>${esc(z.name)}: ${miss.includes('fee') ? 'Liefergebühr' : 'Mindestbestellwert'} fehlt</b><span>Die KI übergibt solche Anrufe an einen Menschen.</span></div></div>`,
        );
    }
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  const value = (label, text, warn) =>
    `<div><dt>${label}</dt><dd${warn ? ' class="is-warn"' : ''}>${warn ? I('alert') : ''}${esc(text)}</dd></div>`;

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
      <p class="zcard__where">${I('pin')}${z.areas.length ? `<span>${esc(areaNames(z))}</span>` : '<span class="is-error">Noch kein Ort</span>'}</p>
    </li>`;
  };

  const zonesPanel = () => `
    <section class="panel" aria-labelledby="h-zones">
      <div class="panel__head">
        <h2 id="h-zones">Lieferzonen ${O.gap('Pflegebefehl für Zonen fehlt (Q47); die Laufzeitrolle darf die Tabelle nur lesen.')}</h2>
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
      <div class="panel__head"><h2 id="h-pickup">Abholung ${O.gap('Abhol-Zeitwert fehlt im Schema; heute nur als Einstellung im Prototyp.')}</h2></div>
      <p class="sumline"><span>KI sagt</span><b>in ca. ${ml(ui.pickup)}</b></p>
      <div class="chips" role="group" aria-label="Abhol-Zeit">${pickupGrid()
        .map((m) => O.pick({ label: ml(m), act: 'pickup', data: { min: m }, key: `pickup-${m}`, on: ui.pickup === m, why: why() }))
        .join('')}</div>
    </section>`;

  const rasterPanel = () => `
    <section class="panel" aria-labelledby="h-raster">
      <div class="panel__head">
        <h2 id="h-raster">Zeitraster</h2>
        ${O.btn({ label: 'Ändern', act: 'raster', why: why(), popup: true, srLabel: 'Zeitraster' })}
      </div>
      <p class="sumline"><span>Lieferung</span><b>${ui.raster.dStep} Min bis ${ml(ui.raster.dMax)}</b></p>
      <p class="sumline"><span>Abholung</span><b>${ui.raster.pStep} Min bis ${ml(ui.raster.pMax)}</b></p>
    </section>`;

  const zoneSheet = () => {
    const f = ui.sheet;
    if (f.remove) {
      return O.sheet({
        title: `${f.name} entfernen?`,
        line: false,
        body: `<ul class="consequences"><li>Adressen dieser Orte liegen dann in keiner Zone mehr.</li><li>Die KI übergibt solche Anrufe an die Annahme.</li><li>Angenommene Bestellungen behalten ihre Werte.</li></ul>`,
        actions: O.btn({ label: 'Zone entfernen', act: 'removeyes', kind: 'primary', big: true }),
      });
    }
    return O.sheet({
      title: f.id ? f.name : 'Neue Zone',
      sub: 'Gilt ab dem nächsten Anruf.',
      body: `
        ${O.field({ id: 'z-name', bind: 'name', label: 'Name', value: f.name, error: f.errors.name, maxlength: 100 })}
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
        <div class="sheet__group">
          <h3>Orte dieser Zone</h3>
          ${
            f.areas.length
              ? `<ul class="setrows">${f.areas
                  .map(
                    (a, n) => `<li class="setrow"><div class="setrow__main"><b>${esc(a.postal_code)}${a.district ? ` ${esc(a.district)}` : ''}</b><span>${a.district ? '' : 'Ganze PLZ'}</span></div><div class="setrow__acts"><button type="button" class="btn" data-act="areadel" data-n="${n}" data-focus-key="areadel-${n}" title="Ort entfernen">${I('close')}<span class="visually-hidden">${esc(a.postal_code)} ${esc(a.district ?? '')} entfernen</span></button></div></li>`,
                  )
                  .join('')}</ul>`
              : '<p class="blocked">Noch kein Ort.</p>'
          }
          <div class="sheet__row">
            ${O.field({ id: 'z-plz', bind: 'plz', label: 'PLZ', value: f.plz, inputmode: 'numeric', maxlength: 20, describedBy: f.errors.area ? 'area-err' : null })}
            ${O.field({ id: 'z-district', bind: 'district', label: 'Ortsteil', opt: true, value: f.district, maxlength: 100 })}
          </div>
          ${f.errors.area ? `<p class="field__error" id="area-err" role="alert">${esc(f.errors.area)}</p>` : ''}
          <div>${O.btn({ label: 'Ort hinzufügen', act: 'areaadd', icon: 'plus' })}</div>
          <p class="panel__hint">Ohne Ortsteil gilt die ganze PLZ.</p>
        </div>
        ${f.id ? `<div class="sheet__group">${O.btn({ label: 'Zone entfernen', act: 'removeask', why: why(), popup: true })}</div>` : ''}`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: f.id ? 'Speichern' : 'Anlegen', act: 'zsave', kind: 'primary', big: true, why: why() })}`,
    });
  };

  const rasterSheet = () => {
    const f = ui.sheet;
    const row = (title, key, opts, label) => `
      <div class="sheet__group"><h3 id="r-${key}">${title}</h3>
        <div class="chips" role="group" aria-labelledby="r-${key}">${opts
          .map((v) => O.pick({ label: label(v), act: 'rset', data: { rkey: key, val: v }, key: `r-${key}-${v}`, on: f[key] === v }))
          .join('')}</div></div>`;
    return O.sheet({
      title: 'Zeitraster',
      body: `
        ${row('Lieferung: Schrittweite', 'dStep', [10, 15, 20, 30], (v) => `${v} Min`)}
        ${row('Lieferung: bis', 'dMax', [60, 90, 120, 180], ml)}
        ${row('Abholung: Schrittweite', 'pStep', [5, 10, 15], (v) => `${v} Min`)}
        ${row('Abholung: bis', 'pMax', [30, 45, 60, 90], ml)}`,
      actions: O.btn({ label: 'Speichern', act: 'rsave', kind: 'primary', big: true, why: why() }),
    });
  };

  const render = () => `
    ${O.head({ title: 'Lieferzonen' })}
    <main class="page">
      ${notes()}
      <div class="page__grid page__grid--zones">
        ${zonesPanel()}
        ${pickupPanel()}
        ${rasterPanel()}
      </div>
    </main>
    ${ui.sheet?.kind === 'zone' ? zoneSheet() : ui.sheet?.kind === 'raster' ? rasterSheet() : ''}`;

  // Doppelte Orte vergleicht der Server normalisiert; hier dieselbe Regel in kurz.
  const norm = (a) => `${a.postal_code.replace(/\s+/g, '')}|${(a.district ?? '').trim().toLocaleLowerCase('de-DE')}`;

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
      areaadd() {
        const f = ui.sheet;
        const plz = f.plz.trim();
        const district = f.district.trim() || null;
        f.errors = { ...f.errors, area: null };
        if (!plz) {
          f.errors.area = 'Bitte eine PLZ eingeben.';
          return 'z-plz';
        }
        const a = { postal_code: plz, district };
        const other = zones.find((z) => z.id !== f.id && z.areas.some((x) => norm(x) === norm(a)));
        if (other || f.areas.some((x) => norm(x) === norm(a))) {
          f.errors.area = `${plz}${district ? ` ${district}` : ''} gehört schon zu ${other ? other.name : 'dieser Zone'}. Ein Ort darf nur zu einer Zone gehören.`;
          return 'z-plz';
        }
        f.areas.push(a);
        f.plz = '';
        f.district = '';
        return 'z-plz';
      },
      areadel({ n }) {
        ui.sheet.areas.splice(Number(n), 1);
        return 'areaadd';
      },
      removeask() {
        ui.sheet.remove = true;
        return 'sheetclose';
      },
      removeyes() {
        const f = ui.sheet;
        zones.splice(zones.findIndex((z) => z.id === f.id), 1);
        ui.sheet = null;
        app.toast(`${f.name} entfernt.`);
        return 'newzone';
      },
      zsave() {
        const f = ui.sheet;
        const errors = {};
        if (!f.name.trim()) errors.name = 'Bitte einen Namen eingeben.';
        const fee = f.fee.trim() ? O.cents(f.fee) : null;
        const min = f.min.trim() ? O.cents(f.min) : null;
        if (f.fee.trim() && fee === null) errors.fee = 'Bitte einen Betrag eingeben, zum Beispiel 2,50.';
        if (f.min.trim() && min === null) errors.min = 'Bitte einen Betrag eingeben, zum Beispiel 15,00.';
        f.errors = errors;
        if (Object.keys(errors).length) return errors.name ? 'z-name' : errors.fee ? 'z-fee' : 'z-min';
        const next = { name: f.name.trim(), minutes: f.minutes, fee, min, areas: f.areas };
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
      raster() {
        ui.sheet = { kind: 'raster', back: 'raster', ...ui.raster };
        return 'sheetclose';
      },
      rset({ rkey, val, focusKey }) {
        ui.sheet[rkey] = Number(val);
        return focusKey;
      },
      rsave() {
        const f = ui.sheet;
        ui.raster = { dStep: f.dStep, dMax: f.dMax, pStep: f.pStep, pMax: f.pMax };
        ui.sheet = null;
        app.toast('Zeitraster gespeichert.');
        return 'raster';
      },
    },
  });
})();
