// Prototyp K10 · Inhaber · Speisekarte (FA-12). Preise, Artikel, Extras, Allergene, Steuersatz, „momentan
// aus“, von der Karte nehmen und wiederherstellen. Eine Änderung gilt ab dem Speichern; aufgenommene
// Bestellungen behalten ihren Preis, ein laufendes KI-Gespräch rechnet mit dem Preis vom Gesprächsbeginn.
// Felder nach packages/schemas (menu.ts, menu-commands.ts). Allergene und Steuersatz nur mit Warnung.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const M = window.fluvoMenu;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Normal'],
    ['bearbeiten', 'Bearbeiten'],
    ['warnung', 'Allergen-Warnung'],
    ['neu', 'Neuer Artikel'],
    ['ohnepreis', 'Ohne Preis'],
    ['archiv', 'Von der Karte'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
  ];
  const s = O.preset ?? 'normal';

  const ALLERGENS = [
    ['gluten', 'Gluten'],
    ['crustaceans', 'Krebstiere'],
    ['eggs', 'Eier'],
    ['fish', 'Fisch'],
    ['peanuts', 'Erdnüsse'],
    ['soybeans', 'Soja'],
    ['milk', 'Milch'],
    ['nuts', 'Schalenfrüchte'],
    ['celery', 'Sellerie'],
    ['mustard', 'Senf'],
    ['sesame', 'Sesam'],
    ['sulphites', 'Sulfite'],
    ['lupin', 'Lupinen'],
    ['molluscs', 'Weichtiere'],
  ];
  const allergenLabel = (k) => ALLERGENS.find(([x]) => x === k)?.[1] ?? k;
  const TAX = { standard: '19 %', reduced: '7 %' };
  const DEFAULT_ALLERGENS = { pizza: ['gluten', 'milk'], pasta: ['gluten', 'eggs', 'milk'], doener: ['gluten', 'milk', 'sesame'], beilagen: [], getraenke: [] };

  // Erfundene Karte aus dem gemeinsamen Bestand, ergänzt um Steuersatz und Allergene (MenuItem).
  const items = M.items.map((i) => ({
    ...i,
    tax: i.cat === 'getraenke' ? 'standard' : 'reduced',
    allergens: [...(DEFAULT_ALLERGENS[i.cat] ?? [])],
    variants: i.variants.map((v) => ({ ...v })),
    options: i.options.map((o) => ({ ...o, price: { ...o.price } })),
  }));
  const archived = [
    { id: 'a1', no: '31', name: 'Pizza Hawaii', by: 'Jana, Annahme · Do 15.10.', variants: [{ name: 'klein', price: 800 }, { name: 'groß', price: 1100 }] },
    { id: 'a2', no: '58', cat: 'pasta', name: 'Lasagne vegetarisch', by: 'Sven · Mo 12.10.', variants: [{ name: '', price: 950 }] },
  ];

  const ui = { sheet: null, online: s !== 'offline', q: '', cat: 'all', empty: s === 'leer', showArchive: s === 'archiv' };

  const pricesOf = (i) =>
    i.variants.map((v) => `${v.name ? `${v.name} ` : ''}${M.euro(v.price)}`).join(' · ');
  const why = () => (ui.online ? null : O.OFFLINE_WHY);

  const openEdit = (id, back, extra = {}) => {
    const i = items.find((x) => x.id === id);
    ui.sheet = {
      kind: 'edit',
      id,
      back,
      prices: Object.fromEntries(i.variants.map((v) => [v.name, O.euroInput(v.price)])),
      extras: Object.fromEntries(i.options.flatMap((o) => Object.entries(o.price).map(([size, c]) => [`${o.id}|${size}`, O.euroInput(c)]))),
      tax: i.tax,
      allergens: [...i.allergens],
      errors: {},
      ...extra,
    };
  };
  const openNew = (extra = {}) => {
    ui.sheet = {
      kind: 'new',
      back: 'new',
      name: '',
      no: '',
      cat: M.categories[0].id,
      sizes: [{ name: '', price: '' }],
      tax: 'reduced',
      allergens: [],
      errors: {},
      ...extra,
    };
  };
  if (s === 'bearbeiten') openEdit(items[0].id, `edit-${items[0].id}`);
  if (s === 'warnung') openEdit(items[0].id, `edit-${items[0].id}`, { allergens: ['gluten', 'milk', 'mustard'], confirm: true });
  if (s === 'neu') openNew();
  if (s === 'ohnepreis') openNew({ name: 'Pizza Spezial', errors: { price: 'Artikel konnte nicht angelegt werden, weil der Preis fehlt.' } });

  // ---------- Liste ----------
  const list = () => {
    if (ui.empty)
      return `<section class="panel" aria-labelledby="h-empty"><h2 id="h-empty">Noch keine Artikel</h2></section>`;
    const q = ui.q.trim().toLocaleLowerCase('de-DE');
    const hit = items.filter(
      (i) => (ui.cat === 'all' || i.cat === ui.cat) && (!q || i.name.toLocaleLowerCase('de-DE').includes(q) || i.no.toLocaleLowerCase('de-DE') === q),
    );
    const cats = M.categories.filter((c) => hit.some((i) => i.cat === c.id));
    if (!hit.length) return `<section class="panel"><p class="panel__hint" role="status">Nichts gefunden.</p></section>`;
    return cats
      .map(
        (c) => `
      <section class="lane" aria-labelledby="c-${c.id}">
        <div class="lane__head"><h2 id="c-${c.id}">${esc(c.name)}</h2><span class="lane__count">${hit.filter((i) => i.cat === c.id).length}</span></div>
        <ul class="items">${hit
          .filter((i) => i.cat === c.id)
          .map(
            (i) => `
          <li class="item${i.available ? '' : ' item--off'}">
            <span class="item__no">${esc(i.no)}</span>
            <span class="item__name">${esc(i.name)}
              ${i.available ? '' : '<span class="item__state">momentan aus</span>'}
              <span class="item__sub">${esc(pricesOf(i))}</span>
              ${i.allergens.length ? '' : '<span class="item__sub">Ohne Allergen-Angabe</span>'}
            </span>
            <div class="item__acts">
              ${O.btn({ label: i.available ? 'Momentan aus' : 'Wieder an', act: 'toggle', data: { id: i.id }, key: `toggle-${i.id}`, why: why(), srLabel: i.name })}
              ${O.btn({ label: 'Bearbeiten', act: 'edit', data: { id: i.id }, key: `edit-${i.id}`, popup: true, srLabel: i.name })}
            </div>
          </li>`,
          )
          .join('')}</ul>
      </section>`,
      )
      .join('');
  };

  const archivePanel = () =>
    ui.empty
      ? ''
      : `
    <section class="panel" aria-labelledby="h-archive">
      <div class="panel__head">
        <h2 id="h-archive">Von der Karte genommen ${O.gap('Liste archivierter Artikel und Route fehlen; archive/restore sind im Kern gebaut.')}</h2>
        ${O.btn({ label: ui.showArchive ? 'Zuklappen' : `Ansehen (${archived.length})`, act: 'archtoggle', key: 'archtoggle' })}
      </div>
      ${
        ui.showArchive
          ? archived.length
            ? `<ul class="setrows">${archived
                .map(
                  (a) => `<li class="setrow"><div class="setrow__main"><b>${esc(a.no)} · ${esc(a.name)}</b><span>${esc(pricesOf(a))}</span><span>Entfernt von ${esc(a.by)}</span></div><div class="setrow__acts">${O.btn({ label: 'Wiederherstellen', act: 'restore', data: { id: a.id }, key: `restore-${a.id}`, why: why(), srLabel: a.name })}</div></li>`,
                )
                .join('')}</ul>
               <p class="panel__hint">Preise und Größen bleiben gespeichert.</p>`
            : '<p class="panel__hint">Nichts von der Karte genommen.</p>'
          : ''
      }
    </section>`;

  // ---------- Bausteine der Blätter ----------
  const allergenChips = (f) => `
    <div class="chips" role="group" aria-label="Allergene">${ALLERGENS.map(([k, l]) =>
      O.pick({ label: l, act: 'allergen', data: { key: k }, key: `al-${k}`, on: f.allergens.includes(k) }),
    ).join('')}</div>`;
  const taxChips = (f) => `
    <div class="chips" role="group" aria-label="Steuersatz">${Object.entries(TAX)
      .map(([k, l]) => O.pick({ label: l, act: 'tax', data: { key: k }, key: `tax-${k}`, on: f.tax === k }))
      .join('')}</div>`;

  // Vergleich mit dem gespeicherten Stand: Nur eine echte Änderung löst die Warnung aus.
  const legalChanges = (f, i) => {
    const out = [];
    const added = f.allergens.filter((a) => !i.allergens.includes(a));
    const removed = i.allergens.filter((a) => !f.allergens.includes(a));
    if (added.length) out.push(`Allergene ergänzt: ${added.map(allergenLabel).join(', ')}`);
    if (removed.length) out.push(`Allergene entfernt: ${removed.map(allergenLabel).join(', ')}`);
    if (f.tax !== i.tax) out.push(`Steuersatz ${TAX[i.tax]} auf ${TAX[f.tax]}`);
    return out;
  };

  const editSheet = () => {
    const f = ui.sheet;
    const i = items.find((x) => x.id === f.id);
    if (f.confirm) {
      const ch = legalChanges(f, i);
      return O.sheet({
        title: 'Rechtliche Angaben ändern?',
        line: false,
        describedBy: 'legal-text',
        body: `<div class="note note--warning" id="legal-text">${I('alert')}<div><b>Du bist für diese Angaben verantwortlich</b><span>Die KI nennt genau, was hier steht. Die Änderung wird protokolliert.</span></div></div>
          <div class="sheet__group"><h3>${esc(i.name)}</h3><ul class="consequences">${ch.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>`,
        actions: O.btn({ label: 'Änderung bestätigen', act: 'legalyes', kind: 'attention', big: true }),
      });
    }
    if (f.archive) {
      return O.sheet({
        title: `${i.name} von der Karte nehmen?`,
        line: false,
        body: `<ul class="consequences"><li>Nicht mehr bestellbar.</li><li>Größen und Preise bleiben gespeichert.</li><li>Wiederherstellen geht mit einem Tipp.</li></ul>`,
        actions: O.btn({ label: 'Von der Karte nehmen', act: 'archiveyes', kind: 'primary', big: true }),
      });
    }
    const hasSizes = i.variants.length > 1 || i.variants[0].name;
    return O.sheet({
      title: i.name,
      sub: `Nummer ${esc(i.no)} · ${esc(M.categories.find((c) => c.id === i.cat)?.name ?? '')} ${O.gap('Name, Nummer und Kategorie lassen sich laut updateMenuItem noch nicht ändern; alle Pflege-Befehle sind im Kern gebaut, aber ohne Route.')}`,
      body: `
        <div class="sheet__group">
          <h3>${hasSizes ? 'Preis je Größe' : 'Preis'}</h3>
          <div class="sheet__row">${i.variants
            .map((v) =>
              O.field({
                id: `price-${v.name || 'std'}`,
                bind: `price:${v.name}`,
                label: `${v.name ? `${v.name[0].toUpperCase()}${v.name.slice(1)} ` : ''}in €`,
                value: f.prices[v.name],
                inputmode: 'decimal',
                error: f.errors[`price:${v.name}`],
              }),
            )
            .join('')}</div>
          <p class="panel__hint">Gilt ab dem Speichern. Aufgenommene Bestellungen behalten ihren Preis.</p>
        </div>
        ${
          i.options.length
            ? `<details class="more"${f.openExtras ? ' open' : ''}>
                <summary>${I('chevron')}Extras und Aufpreise (${i.options.length})</summary>
                <div class="more__body">
                  <p class="panel__hint">Der Aufpreis gilt je Größe. ${O.gap('Für Extras gibt es noch keinen Pflege-Befehl; das Schema kennt MenuOption und MenuOptionVariantPrice.')}</p>
                  ${i.options
                    .map(
                      (o) => `<div class="sheet__group"><h3>${esc(o.name)}</h3><div class="sheet__row">${Object.keys(o.price)
                        .map((size) =>
                          O.field({
                            id: `ex-${o.id}-${size || 'std'}`,
                            bind: `extra:${o.id}|${size}`,
                            label: `${size ? `${size[0].toUpperCase()}${size.slice(1)} ` : 'Aufpreis '}in €`,
                            value: f.extras[`${o.id}|${size}`],
                            inputmode: 'decimal',
                          }),
                        )
                        .join('')}</div></div>`,
                    )
                    .join('')}
                </div>
              </details>`
            : ''
        }
        <details class="more"${f.openLegal ? ' open' : ''}>
          <summary>${I('chevron')}Allergene und Steuersatz</summary>
          <div class="more__body">
            <h3 class="form__title">Allergene</h3>
            ${allergenChips(f)}
            <p class="panel__hint">Ohne Angabe sagt die KI „Dazu habe ich keine Angabe“.</p>
            <h3 class="form__title">Steuersatz</h3>
            ${taxChips(f)}
          </div>
        </details>
        <div class="sheet__group">
          ${O.btn({ label: 'Von der Karte nehmen', act: 'archiveask', why: why(), popup: true })}
        </div>`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Speichern', act: 'save', kind: 'primary', big: true, why: why() })}`,
    });
  };

  const newSheet = () => {
    const f = ui.sheet;
    return O.sheet({
      title: 'Neuer Artikel',
      body: `
        ${f.errors.price ? `<div class="note note--error" role="alert">${I('error')}<div><b>${esc(f.errors.price)}</b></div></div>` : ''}
        ${O.field({ id: 'new-name', bind: 'name', label: 'Name', value: f.name, error: f.errors.name, maxlength: 100 })}
        <div class="sheet__group">
          <h3 id="new-cat">Kategorie</h3>
          <div class="chips" role="group" aria-labelledby="new-cat">${M.categories
            .map((c) => O.pick({ label: c.name, act: 'newcat', data: { key: c.id }, key: `newcat-${c.id}`, on: f.cat === c.id }))
            .join('')}</div>
        </div>
        ${O.field({ id: 'new-no', bind: 'no', label: 'Nummer', opt: true, value: f.no, error: f.errors.no, maxlength: 16 })}
        <div class="sheet__group">
          <h3>Preis</h3>
          ${f.sizes
            .map(
              (z, n) => `<div class="sheet__row sheet__row--end">
                ${O.field({ id: `sz-name-${n}`, bind: `szname:${n}`, label: f.sizes.length > 1 ? 'Größe' : 'Größe', opt: f.sizes.length === 1, value: z.name, error: f.errors[`szname:${n}`] })}
                ${O.field({ id: `sz-price-${n}`, bind: `szprice:${n}`, label: 'Preis in €', value: z.price, inputmode: 'decimal', error: f.errors[`szprice:${n}`] })}
                ${f.sizes.length > 1 ? `<button type="button" class="btn" data-act="szdel" data-n="${n}" data-focus-key="szdel-${n}" title="Größe entfernen">${I('close')}<span class="visually-hidden">Größe ${n + 1} entfernen</span></button>` : ''}
              </div>`,
            )
            .join('')}
          <div>${O.btn({ label: 'Größe hinzufügen', act: 'szadd', icon: 'plus' })}</div>
        </div>
        <div class="sheet__group"><h3>Steuersatz</h3>${taxChips(f)}</div>
        <div class="sheet__group"><h3>Allergene</h3>${allergenChips(f)}<p class="panel__hint">Du bist für diese Angaben verantwortlich.</p></div>`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Anlegen', act: 'create', kind: 'primary', big: true, why: why() })}`,
    });
  };

  const render = () => {
    const off = items.filter((i) => !i.available).length;
    return `
    ${O.head({ title: 'Speisekarte', sub: `${items.length} Artikel${off ? ` · ${off} momentan aus` : ''}` })}
    <main class="page">
      ${ui.online ? '' : `<div class="notes">${O.offlineNote()}</div>`}
      ${
        ui.empty
          ? ''
          : `<section class="panel" aria-label="Suchen und filtern">
              <div class="panel__head">
                <div class="search card-search"><div class="search__box">${I('search')}<input class="search__input" id="q" type="search" data-bind="q" data-focus-key="q" placeholder="Name oder Nummer" aria-label="Artikel suchen" value="${esc(ui.q)}" autocomplete="off" /></div></div>
                ${O.btn({ label: 'Neuer Artikel', act: 'new', kind: 'primary', icon: 'plus', why: why(), popup: true })}
              </div>
              <div class="chips" role="group" aria-label="Kategorie">${[{ id: 'all', name: 'Alle' }, ...M.categories]
                .map((c) => O.pick({ label: c.name, act: 'cat', data: { key: c.id }, key: `cat-${c.id}`, on: ui.cat === c.id }))
                .join('')}</div>
            </section>`
      }
      ${ui.empty ? `<div>${O.btn({ label: 'Neuer Artikel', act: 'new', kind: 'primary', icon: 'plus', why: why(), popup: true })}</div>` : ''}
      <div class="page__lanes">${list()}</div>
      ${archivePanel()}
    </main>
    ${ui.sheet?.kind === 'edit' ? editSheet() : ui.sheet?.kind === 'new' ? newSheet() : ''}`;
  };

  const validateEdit = (f, i) => {
    const errors = {};
    for (const v of i.variants)
      if (O.cents(f.prices[v.name]) === null) errors[`price:${v.name}`] = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';
    return errors;
  };
  const commitEdit = (f, i) => {
    for (const v of i.variants) v.price = O.cents(f.prices[v.name]);
    for (const o of i.options)
      for (const size of Object.keys(o.price)) {
        const c = O.cents(f.extras[`${o.id}|${size}`]);
        if (c !== null) o.price[size] = c;
      }
    i.tax = f.tax;
    i.allergens = [...f.allergens];
  };

  const app = O.mount({
    ui,
    render,
    current: 'karte',
    onInput(key, value, input) {
      if (key === 'q') {
        // Neu zeichnen ersetzt das Feld; der Cursor bleibt, wo er war, auch mitten im Wort.
        const at = input.selectionStart;
        ui.q = value;
        app.paint('q');
        document.getElementById('q')?.setSelectionRange(at, at);
        return;
      }
      const f = ui.sheet;
      if (!f) return;
      if (key.startsWith('price:')) f.prices[key.slice(6)] = value;
      else if (key.startsWith('extra:')) {
        f.extras[key.slice(6)] = value;
        f.openExtras = true;
      }
      else if (key.startsWith('szname:')) f.sizes[Number(key.slice(7))].name = value;
      else if (key.startsWith('szprice:')) f.sizes[Number(key.slice(8))].price = value;
      else f[key] = value;
    },
    acts: {
      cat({ key }) {
        ui.cat = key;
      },
      toggle({ id }) {
        const i = items.find((x) => x.id === id);
        i.available = !i.available;
        app.toast(i.available ? `${i.name} ist wieder bestellbar.` : `${i.name} ist momentan aus. Das bleibt so, bis jemand es wieder einschaltet.`);
      },
      edit({ id, focusKey }) {
        openEdit(id, focusKey);
        return 'sheetclose';
      },
      new() {
        openNew();
        return 'sheetclose';
      },
      archtoggle() {
        ui.showArchive = !ui.showArchive;
      },
      restore({ id }) {
        const k = archived.findIndex((a) => a.id === id);
        const [a] = archived.splice(k, 1);
        items.push({ cat: 'pizza', options: [], base: [], tax: 'reduced', allergens: [], ...a, available: true });
        app.toast(`${a.name} ist wieder auf der Karte, mit den alten Preisen.`);
        // Der Knopf verschwindet mit dem Eintrag; der Kopf des Abschnitts bleibt immer stehen.
        return 'archtoggle';
      },
      allergen({ key, focusKey }) {
        const f = ui.sheet;
        f.allergens = f.allergens.includes(key) ? f.allergens.filter((a) => a !== key) : [...f.allergens, key];
        f.openLegal = true;
        return focusKey;
      },
      tax({ key, focusKey }) {
        ui.sheet.tax = key;
        ui.sheet.openLegal = true;
        return focusKey;
      },
      save() {
        const f = ui.sheet;
        const i = items.find((x) => x.id === f.id);
        f.errors = validateEdit(f, i);
        const first = Object.keys(f.errors)[0];
        if (first) return `price-${first.slice(6) || 'std'}`;
        if (legalChanges(f, i).length) {
          f.confirm = true;
          return 'sheetclose';
        }
        commitEdit(f, i);
        const back = f.back;
        ui.sheet = null;
        app.toast(`${i.name} gespeichert. Gilt ab dem nächsten Anruf.`);
        return back;
      },
      legalyes() {
        const f = ui.sheet;
        const i = items.find((x) => x.id === f.id);
        commitEdit(f, i);
        const back = f.back;
        ui.sheet = null;
        app.toast(`${i.name} gespeichert und protokolliert.`);
        return back;
      },
      archiveask() {
        ui.sheet.archive = true;
        return 'sheetclose';
      },
      archiveyes() {
        const f = ui.sheet;
        const k = items.findIndex((x) => x.id === f.id);
        const [i] = items.splice(k, 1);
        archived.unshift({ ...i, by: 'Sven · Fr 16.10.' });
        ui.sheet = null;
        ui.showArchive = true;
        app.toast(`${i.name} ist von der Karte. Wiederherstellen geht unten.`);
        return 'archtoggle';
      },
      newcat({ key, focusKey }) {
        ui.sheet.cat = key;
        return focusKey;
      },
      szadd() {
        const f = ui.sheet;
        f.sizes.push({ name: '', price: '' });
        return `sz-name-${f.sizes.length - 1}`;
      },
      szdel({ n }) {
        ui.sheet.sizes.splice(Number(n), 1);
        return 'szadd';
      },
      create() {
        const f = ui.sheet;
        const errors = {};
        if (!f.name.trim()) errors.name = 'Bitte einen Namen eingeben.';
        if (f.no.trim() && items.some((i) => i.no.toLocaleLowerCase('de-DE') === f.no.trim().toLocaleLowerCase('de-DE')))
          errors.no = `Nummer ${f.no.trim()} gibt es schon.`;
        const filled = f.sizes.filter((z) => z.price.trim());
        if (!filled.length) errors.price = 'Artikel konnte nicht angelegt werden, weil der Preis fehlt.';
        f.sizes.forEach((z, n) => {
          if (z.price.trim() && O.cents(z.price) === null) errors[`szprice:${n}`] = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';
          if (f.sizes.length > 1 && !z.name.trim()) errors[`szname:${n}`] = 'Bitte die Größe benennen.';
        });
        const names = f.sizes.map((z) => z.name.trim()).filter(Boolean);
        if (new Set(names).size !== names.length) errors['szname:0'] = 'Jede Größe darf es nur einmal geben.';
        f.errors = errors;
        if (Object.keys(errors).length) {
          const first = Object.keys(errors)[0];
          return first === 'name' ? 'new-name' : first === 'no' ? 'new-no' : first.startsWith('szname') ? `sz-name-${first.slice(7)}` : first.startsWith('szprice') ? `sz-price-${first.slice(8)}` : 'sz-price-0';
        }
        const id = `n${Date.now()}`;
        items.push({
          id,
          no: f.no.trim() || '–',
          name: f.name.trim(),
          cat: f.cat,
          variants: f.sizes.map((z) => ({ name: z.name.trim(), price: O.cents(z.price) })),
          options: [],
          base: [],
          available: true,
          tax: f.tax,
          allergens: [...f.allergens],
        });
        ui.sheet = null;
        ui.cat = f.cat;
        app.toast(`${f.name.trim()} angelegt. Gilt ab dem nächsten Anruf.`);
        return `edit-${id}`;
      },
    },
  });
})();
