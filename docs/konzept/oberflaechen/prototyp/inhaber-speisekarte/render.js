// Prototyp K10 · Inhaber · Speisekarte (FA-12). Preise, Artikel, Extras, Allergene, Steuersatz, „momentan
// aus“, von der Karte nehmen und wiederherstellen. Eine Änderung gilt ab dem Speichern; aufgenommene
// Bestellungen behalten ihren Preis, ein laufendes KI-Gespräch rechnet mit dem Preis vom Gesprächsbeginn.
// Felder nach packages/schemas (menu.ts, menu-commands.ts). Allergene und Steuersatz nur mit Warnung.
// Zutaten und Ausgleich je Gericht nach ADR 0049: Jede Änderung gilt für sich ab dem Speichern.
// Pflicht-Auswahl je Gericht nach ADR 0055 (Wahlgruppen wie „Nudelsorte“, Aufpreis pauschal je Option): Jede Änderung
// gilt für sich ab dem Speichern; Entfernen heißt archivieren, die letzte Option einer Gruppe bleibt.
// Umhängen, Umwandeln und Bepreisen nach ADR 0054 (Nachtrag): Ein Gericht mit Preisen je Größe wechselt die Kategorie,
// gleichnamige Größen nehmen ihren Preis mit; was wegfiele, nennt der Server, und erst eine Rückfrage lässt es los. Ein
// Einheitspreis kann Preis einer Größe werden. Ein abgenommenes Gericht ohne Preis bekommt erst einen, dann kommt es zurück.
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
    ['zutaten', 'Zutaten'],
    ['zutaten-leer', 'Zutaten leer'],
    ['zutat-neu', 'Zutat neu'],
    ['zutat-aendern', 'Zutat ändern'],
    ['zutat-doppelt', 'Name schon vergeben'],
    ['zutat-betrag', 'Betrag ungültig'],
    ['zutat-offline', 'Zutaten offline'],
    ['zutat-speichert', 'Speichern läuft'],
    ['zutat-gespeichert', 'Gespeichert'],
    ['kategorien', 'Kategorien'],
    ['kategorie-doppelt', 'Kategorie doppelt'],
    ['kategorie-belegt', 'Kategorie mit Artikeln'],
    ['kategorie-entfernen', 'Leere Kategorie entfernen'],
    ['groessen', 'Größen der Kategorie'],
    ['groesse-belegt', 'Größe einziger Preis'],
    ['preis-neu', 'Preis für neue Größe'],
    ['wahl', 'Wahlgruppen'],
    ['wahl-neu', 'Wahlgruppe neu'],
    ['wahl-option', 'Option ändern'],
    ['wahl-letzte', 'Letzte Option'],
    ['wahl-uebernehmen', 'Übernehmen von'],
    ['wahl-doppelt', 'Übernehmen: Name schon da'],
    ['einheit-groesse', 'Einheitspreis für eine Größe'],
    ['umhaengen', 'Kategorie wechseln mit Rückfrage'],
    ['preis-eintragen', 'Preis eintragen und zurückholen'],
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
  const SAVE_MS = 800;
  const CREDIT_ERROR = 'Bitte einen Betrag eingeben, zum Beispiel 1,50.';
  const DEFAULT_ALLERGENS = { pizza: ['gluten', 'milk'], pasta: ['gluten', 'eggs', 'milk'], doener: ['gluten', 'milk', 'sesame'], beilagen: [], getraenke: [] };

  // Erfundene Karte aus dem gemeinsamen Bestand, ergänzt um Steuersatz und Allergene (MenuItem).
  const items = M.items.map((i) => ({
    ...i,
    tax: i.cat === 'getraenke' ? 'standard' : 'reduced',
    allergens: [...(DEFAULT_ALLERGENS[i.cat] ?? [])],
    // Erfundener Bestand: Der Ausgleich ist ein flacher Wert, hier so gewählt, dass ein gleich teures Extra in jeder Größe kostenlos bleibt.
    ingredients: i.base.map((b) => ({
      id: b.id,
      name: b.name,
      credit: Math.max(0, ...Object.values(i.options.find((o) => o.id === b.as)?.price ?? {})),
    })),
    variants: i.variants.map((v) => ({ ...v })),
    options: i.options.map((o) => ({ ...o, price: { ...o.price } })),
    choices: (i.choices ?? []).map((g) => ({ ...g, options: g.options.map((o) => ({ ...o })) })),
  }));
  const archived = [
    { id: 'a1', no: '31', cat: 'pizza', name: 'Pizza Hawaii', by: 'Jana, Annahme · Do 15.10.', variants: [{ name: 'klein', price: 800 }, { name: 'groß', price: 1100 }] },
    { id: 'a2', no: '58', cat: 'pasta', name: 'Lasagne vegetarisch', by: 'Sven · Mo 12.10.', variants: [{ name: '', price: 950 }] },
    // Ohne Preis: Seine Größen wurden entfernt, während es von der Karte war. Erst ein Preis, dann zurück.
    { id: 'a3', no: '27', cat: 'pizza', name: 'Pizza Spinaci', by: 'Sven · Di 10.11.', variants: [], options: [{ id: 'kaese', name: 'Extra Käse' }] },
  ];

  // Kategorien in der Reihenfolge von Karte und Annahme (sort_order). Entfernen geht nur leer: Auch ein von der Karte
  // genommenes Gericht hält seine Kategorie, damit es beim Wiederherstellen dorthin zurückkommt.
  const cats = M.categories.map((c) => ({ ...c }));
  // Größen gehören der Kategorie (ADR 0054); je Gericht steht nur der Preis. Ein Gericht ohne Größen hat einen
  // Einheitspreis (Variante ohne Namen).
  for (const c of cats) {
    c.sizes = [];
    for (const i of items.filter((x) => x.cat === c.id))
      for (const v of i.variants)
        if (v.name && !c.sizes.some((z) => z.name === v.name)) c.sizes.push({ id: `${c.id}-${v.name}`, name: v.name });
  }
  const sizesOf = (catId) => cats.find((c) => c.id === catId)?.sizes ?? [];
  const singleOf = (i) => i.variants.length === 1 && !i.variants[0].name;
  if (s === 'preis-neu' || s === 'groessen' || s === 'groesse-belegt') {
    const pizza = cats.find((c) => c.id === 'pizza');
    pizza.sizes.push({ id: 'pizza-party', name: 'Party' });
  }
  if (s === 'kategorie-entfernen') cats.push({ id: 'dessert', name: 'Dessert' });
  // Pasta bekommt Größen; „Klein“ ist das Gegenstück zu „klein“ der Pizza, „groß“ hat dort keins.
  if (s === 'umhaengen') cats.find((c) => c.id === 'pasta').sizes = [{ id: 'pasta-klein', name: 'Klein' }, { id: 'pasta-familie', name: 'Familie' }];
  // Pizza Tonno hat einen Einheitspreis, die Kategorie aber Größen.
  if (s === 'einheit-groesse') items.find((i) => i.id === 'i24').variants = [{ name: '', price: 990 }];

  const ui = { sheet: null, online: s !== 'offline' && s !== 'zutat-offline', q: '', cat: 'all', empty: s === 'leer', showArchive: s === 'archiv' || s === 'preis-eintragen' };

  const pricesOf = (i) =>
    i.variants.map((v) => `${v.name ? `${v.name} ` : ''}${M.euro(v.price)}`).join(' · ');
  const why = () => (ui.online ? null : O.OFFLINE_WHY);

  const openEdit = (id, back, extra = {}) => {
    const i = items.find((x) => x.id === id);
    ui.sheet = {
      kind: 'edit',
      id,
      back,
      prices: Object.fromEntries(
        singleOf(i)
          ? [['', O.euroInput(i.variants[0].price)]]
          : sizesOf(i.cat).map((z) => [z.name, O.euroInput(i.variants.find((v) => v.name === z.name)?.price ?? null)]),
      ),
      extras: Object.fromEntries(i.options.flatMap((o) => Object.entries(o.price).map(([size, c]) => [`${o.id}|${size}`, O.euroInput(c)]))),
      tax: i.tax,
      allergens: [...i.allergens],
      cat: i.cat,
      // Einheitspreis in einer Kategorie mit Größen: `null` heißt, er gilt weiter für alle.
      priceSize: null,
      errors: {},
      ...extra,
    };
  };
  const ingredientsOf = (i) => (i.ingredients ??= []);
  const sameName = (a, b) => a.trim().toLocaleLowerCase('de-DE') === b.trim().toLocaleLowerCase('de-DE');
  const ingDraft = (z, extra = {}) => ({
    id: z?.id ?? null,
    was: z?.name ?? '',
    name: z?.name ?? '',
    credit: O.euroInput(z?.credit ?? 0),
    errors: {},
    ask: false,
    ...extra,
  });
  const openNew = (extra = {}) => {
    ui.sheet = {
      kind: 'new',
      back: 'new',
      name: '',
      no: '',
      cat: cats[0].id,
      prices: {},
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

  // Zustände der Zutaten: alle bei Pizza Funghi, dem Gericht aus Sirats Beispiel.
  const demo = items.find((i) => i.id === 'i23b');
  const demoChamp = demo.ingredients.find((z) => z.name === 'Champignons');
  const ingPreset = {
    zutaten: {},
    'zutaten-leer': {},
    'zutat-neu': { ing: ingDraft() },
    'zutat-aendern': { ing: ingDraft(demoChamp) },
    'zutat-doppelt': { ing: ingDraft(null, { name: 'Champignons', credit: '1,20', errors: { name: 'Champignons gibt es bei diesem Gericht schon.' } }) },
    'zutat-betrag': { ing: ingDraft(null, { name: 'Zwiebeln', credit: '1,2x', errors: { credit: CREDIT_ERROR } }) },
    'zutat-offline': {},
    'zutat-speichert': { ingBusy: { id: null, name: 'Zwiebeln', credit: 120, word: 'Wird gespeichert' } },
    'zutat-gespeichert': { ingSaved: demoChamp.id },
  }[s];
  if (s === 'zutaten-leer') demo.ingredients = [];
  if (ingPreset) openEdit(demo.id, `edit-${demo.id}`, { openIng: true, ...ingPreset });

  // ---------- Kategorien ----------
  const catDraft = (extra = {}) => ({ kind: 'cats', back: 'cats', newName: '', newError: null, rename: null, ask: null, full: null, ...extra });
  const catPreset = {
    kategorien: {},
    'kategorie-doppelt': { newName: 'pizza', newError: 'Pizza gibt es schon.' },
    'kategorie-belegt': { full: 'getraenke' },
    'kategorie-entfernen': { ask: 'dessert' },
  }[s];
  if (catPreset) ui.sheet = catDraft(catPreset);
  if (s === 'groessen' || s === 'groesse-belegt')
    ui.sheet = { kind: 'sizes', back: 'sizes-pizza', cat: 'pizza', newName: '', newError: null, rename: null, ask: null, full: s === 'groesse-belegt' ? 'pizza-klein' : null };
  if (s === 'groesse-belegt') {
    const margherita = items.find((i) => i.id === 'i23');
    margherita.variants = margherita.variants.filter((v) => v.name === 'klein');
  }
  if (s === 'preis-neu') openEdit('i23', 'edit-i23', { prices: { klein: '7,50', groß: '10,50', Party: '18,90' } });
  if (s === 'einheit-groesse') openEdit('i24', 'edit-i24', { priceSize: 'groß' });
  // Der Server hat beim ersten Speichern gemeldet, was wegfiele; die Namen stehen hier nur zum Zeigen.
  if (s === 'umhaengen') openEdit('i23', 'edit-i23', { cat: 'pasta', openDetails: true, move: { goes: [['klein', 'Klein']], drops: ['groß'] } });
  const archPriceDraft = (id) => ({ kind: 'archprice', id, back: `archprice-${id}`, prices: {}, extras: {}, errors: {} });
  if (s === 'preis-eintragen') ui.sheet = archPriceDraft('a3');

  // ---------- Pflicht-Auswahl (ADR 0055) ----------
  const MAX_GROUPS = 5;
  const MAX_CHOICES = 20;
  const choiceRow = (o = {}) => ({ name: o.name ?? '', price: O.euroInput(o.price ?? 0) });
  const chNew = () => ({ kind: 'new', name: '', rows: [choiceRow(), choiceRow()], errors: {} });
  const casa = items.find((i) => i.id === 'i9');
  const lasagne = items.find((i) => i.cat === 'pasta' && i.id !== 'i9' && !i.choices.length);
  const wahlPreset = {
    wahl: {},
    'wahl-neu': { ch: chNew() },
    'wahl-option': { ch: { kind: 'editc', gid: 'g-nudel', cid: 'tagliatelle', name: 'Tagliatelle', price: '0,50', errors: {} } },
    'wahl-letzte': {},
    'wahl-uebernehmen': { ch: { kind: 'copy', from: 'i9', error: null } },
    'wahl-doppelt': { ch: { kind: 'copy', from: 'i9', error: 'Nudelsorte gibt es bei diesem Gericht schon. Erst hier umbenennen oder entfernen, dann übernehmen.' } },
  }[s];
  if (s === 'wahl-letzte') casa.choices[0].options = casa.choices[0].options.slice(0, 1);
  if (s === 'wahl-doppelt') lasagne.choices = [{ id: 'g-l', name: 'Nudelsorte', options: [{ id: 'l-penne', name: 'Penne', price: 0 }] }];
  if (wahlPreset) {
    const target = s === 'wahl-uebernehmen' || s === 'wahl-doppelt' ? lasagne : casa;
    openEdit(target.id, `edit-${target.id}`, { openChoices: true, ...wahlPreset });
  }
  // Gerichte einer Kategorie, auch die von der Karte genommenen.
  const catItems = (id) => items.filter((i) => i.cat === id).length;
  const catArchived = (id) => archived.filter((a) => a.cat === id).length;
  const catCountText = (id) => {
    const on = catItems(id);
    const off = catArchived(id);
    if (!on && !off) return 'Leer';
    return [on ? `${on} Artikel` : '', off ? `${off} von der Karte genommen` : ''].filter(Boolean).join(' · ');
  };
  const fullWhy = (c) => `${c.name} hat noch Artikel. Erst die Artikel in eine andere Kategorie verschieben, dann entfernen.`;
  const sameCat = (a, b) => a.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE') === b.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
  const arrowBtn = (c, dir, n) => {
    const edge = dir === 'up' ? n === 0 : n === cats.length - 1;
    const w = why() ?? (edge ? (dir === 'up' ? 'Steht schon ganz oben.' : 'Steht schon ganz unten.') : null);
    const label = `${c.name} ${dir === 'up' ? 'nach oben' : 'nach unten'}`;
    return `<button type="button" class="btn btn--square" data-act="catmove" data-id="${c.id}" data-dir="${dir}" data-focus-key="cat${dir}-${c.id}" title="${dir === 'up' ? 'Nach oben' : 'Nach unten'}"${w ? ` aria-disabled="true" data-why="${esc(w)}"` : ''}>${I(dir)}<span class="visually-hidden">${esc(label)}${w ? `. Gesperrt. ${esc(w)}` : ''}</span></button>`;
  };
  const catSheet = () => {
    const f = ui.sheet;
    const busy = f.rename || f.ask ? 'Erst diese Kategorie speichern oder abbrechen.' : null;
    const row = (c, n) => {
      if (f.rename?.id === c.id)
        return `<li><div class="ingform" role="group" aria-labelledby="cat-ren-title">
          <h3 class="form__title" id="cat-ren-title">${esc(c.name)} umbenennen</h3>
          ${O.field({ id: 'cat-ren', bind: 'catren', label: 'Name', value: f.rename.name, error: f.rename.error, maxlength: 50 })}
          <div class="ingform__acts">${O.btn({ label: 'Speichern', act: 'catrensave', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'catrencancel' })}</div>
        </div></li>`;
      if (f.ask === c.id)
        return `<li><div class="ingform" role="group" aria-labelledby="cat-ask-title">
          <p class="form__title" id="cat-ask-title">${esc(c.name)} entfernen?</p>
          <p class="panel__hint">Die Kategorie ist leer. Karte und Annahme zeigen sie danach nicht mehr.</p>
          <div class="ingform__acts">${O.btn({ label: 'Entfernen', act: 'catdelyes', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'catdelno' })}</div>
        </div></li>`;
      const full = catItems(c.id) + catArchived(c.id) > 0;
      return `<li class="setrow catrow" draggable="${why() || busy ? 'false' : 'true'}" data-cat="${c.id}">
        <span class="catrow__grip" aria-hidden="true">${I('grip')}</span>
        <div class="setrow__main"><b>${esc(c.name)}</b><span>${esc(catCountText(c.id))}</span>
          ${f.full === c.id ? `<span class="is-error" role="alert">${esc(fullWhy(c))}</span>` : ''}</div>
        <div class="setrow__acts">
          ${arrowBtn(c, 'up', n)}${arrowBtn(c, 'down', n)}
          ${O.btn({ label: 'Umbenennen', act: 'catren', data: { id: c.id }, key: `catren-${c.id}`, why: why() ?? busy, srLabel: c.name })}
          ${O.btn({ label: 'Entfernen', act: 'catdel', data: { id: c.id }, key: `catdel-${c.id}`, why: why() ?? busy ?? (full ? fullWhy(c) : null), srLabel: c.name })}
          ${O.btn({ label: `Größen (${c.sizes.length})`, act: 'sizes', data: { id: c.id }, key: `sizes-${c.id}`, why: busy, srLabel: c.name, popup: true })}
        </div>
      </li>`;
    };
    return O.sheet({
      title: 'Kategorien',
      body: `
        <p class="panel__hint">In dieser Reihenfolge erscheinen sie auf der Karte und in der Annahme. Mit den Pfeilen verschieben oder ziehen.</p>
        <ol class="setrows catrows">${cats.map(row).join('')}</ol>
        <div class="catnew">
          ${O.field({ id: 'cat-new', bind: 'catnew', label: 'Neue Kategorie', value: f.newName, error: f.newError, maxlength: 50 })}
          <div>${O.btn({ label: 'Anlegen', act: 'catnew', icon: 'plus', why: why() ?? busy })}</div>
        </div>`,
      actions: ui.online ? '' : `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>`,
    });
  };
  // Gerichte, für die diese Größe der einzige Preis ist: Entfernen ließe sie ohne Preis (ADR 0054).
  const soleOn = (c, z) => items.filter((i) => i.cat === c.id && i.variants.length === 1 && i.variants[0].name === z.name);
  const pricedOn = (c, z) => items.filter((i) => i.cat === c.id && i.variants.some((v) => v.name === z.name));
  const sizeSheet = () => {
    const f = ui.sheet;
    const c = cats.find((x) => x.id === f.cat);
    const busy = f.rename || f.ask ? 'Erst diese Größe speichern oder abbrechen.' : null;
    const row = (z, n) => {
      if (f.rename?.id === z.id)
        return `<li><div class="ingform" role="group" aria-labelledby="sz-ren-title">
          <h3 class="form__title" id="sz-ren-title">${esc(z.name)} umbenennen</h3>
          ${O.field({ id: 'sz-ren', bind: 'szren', label: 'Name', value: f.rename.name, error: f.rename.error, maxlength: 50 })}
          <div class="ingform__acts">${O.btn({ label: 'Speichern', act: 'szrensave', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'szrencancel' })}</div>
        </div></li>`;
      if (f.ask === z.id)
        return `<li><div class="ingform" role="group" aria-labelledby="sz-ask-title">
          <p class="form__title" id="sz-ask-title">${esc(z.name)} entfernen?</p>
          <p class="panel__hint">${pricedOn(c, z).length ? `${pricedOn(c, z).length} Gerichte verlieren den Preis für diese Größe.` : 'Kein Gericht hat einen Preis für diese Größe.'} Aufgenommene Bestellungen bleiben, wie sie sind.</p>
          <div class="ingform__acts">${O.btn({ label: 'Entfernen', act: 'szdelyes', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'szdelno' })}</div>
        </div></li>`;
      const sole = soleOn(c, z);
      const soleWhy = sole.length ? `${sole[0].name} hätte dann keinen Preis mehr. Erst dort einen anderen Preis eintragen oder das Gericht von der Karte nehmen.` : null;
      const arrow = (dir) => {
        const edge = dir === 'up' ? n === 0 : n === c.sizes.length - 1;
        const w = why() ?? busy ?? (edge ? (dir === 'up' ? 'Steht schon ganz oben.' : 'Steht schon ganz unten.') : null);
        return `<button type="button" class="btn btn--square" data-act="szmove" data-id="${z.id}" data-dir="${dir}" data-focus-key="sz${dir}-${z.id}" title="${dir === 'up' ? 'Nach oben' : 'Nach unten'}"${w ? ` aria-disabled="true" data-why="${esc(w)}"` : ''}>${I(dir)}<span class="visually-hidden">${esc(`${z.name} ${dir === 'up' ? 'nach oben' : 'nach unten'}`)}${w ? `. Gesperrt. ${esc(w)}` : ''}</span></button>`;
      };
      return `<li class="setrow catrow">
        <span class="catrow__grip" aria-hidden="true">${I('grip')}</span>
        <div class="setrow__main"><b>${esc(z.name)}</b><span>${pricedOn(c, z).length ? `${pricedOn(c, z).length} Gerichte mit Preis` : 'Noch kein Preis, nicht bestellbar'}</span>
          ${f.full === z.id ? `<span class="is-error" role="alert">${esc(soleWhy ?? '')}</span>` : ''}</div>
        <div class="setrow__acts">
          ${arrow('up')}${arrow('down')}
          ${O.btn({ label: 'Umbenennen', act: 'szren', data: { id: z.id }, key: `szren-${z.id}`, why: why() ?? busy, srLabel: z.name })}
          ${O.btn({ label: 'Entfernen', act: 'szdel', data: { id: z.id }, key: `szdel-${z.id}`, why: why() ?? busy ?? soleWhy, srLabel: z.name })}
        </div>
      </li>`;
    };
    return O.sheet({
      title: `Größen: ${c.name}`,
      body: `
        <p class="panel__hint">Gelten für alle Gerichte der Kategorie; den Preis trägt jedes Gericht selbst ein. Eine neue Größe ist erst bestellbar, wenn ein Gericht dafür einen Preis hat.</p>
        ${c.sizes.length ? `<ol class="setrows catrows">${c.sizes.map(row).join('')}</ol>` : '<p class="panel__hint">Keine Größen: Jedes Gericht hat einen Preis.</p>'}
        <div class="catnew">
          ${O.field({ id: 'sz-new', bind: 'sznew', label: 'Neue Größe', value: f.newName, error: f.newError, maxlength: 50 })}
          <div>${O.btn({ label: 'Anlegen', act: 'sznew', icon: 'plus', why: why() ?? busy })}</div>
        </div>`,
      actions: ui.online ? '' : `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>`,
    });
  };
  const moveCat = (id, to) => {
    const from = cats.findIndex((c) => c.id === id);
    const [c] = cats.splice(from, 1);
    cats.splice(to, 0, c);
    app.toast(`${c.name} steht jetzt an Platz ${to + 1}. Gilt ab sofort für Karte und Annahme.`);
  };

  // ---------- Liste ----------
  const list = () => {
    if (ui.empty)
      return `<section class="panel" aria-labelledby="h-empty"><h2 id="h-empty">Noch keine Artikel</h2></section>`;
    const q = ui.q.trim().toLocaleLowerCase('de-DE');
    const hit = items.filter(
      (i) => (ui.cat === 'all' || i.cat === ui.cat) && (!q || i.name.toLocaleLowerCase('de-DE').includes(q) || i.no.toLocaleLowerCase('de-DE') === q),
    );
    const shown = cats.filter((c) => hit.some((i) => i.cat === c.id));
    if (!hit.length) return `<section class="panel"><p class="panel__hint" role="status">Nichts gefunden.</p></section>`;
    return shown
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
                  (a) => `<li class="setrow"><div class="setrow__main"><b>${esc(a.no)} · ${esc(a.name)}</b><span>${a.variants.length ? esc(pricesOf(a)) : 'Ohne Preis: Erst einen eintragen, dann kommt es zurück.'}</span><span>Entfernt von ${esc(a.by)}</span></div><div class="setrow__acts">${
                    a.variants.length
                      ? O.btn({ label: 'Wiederherstellen', act: 'restore', data: { id: a.id }, key: `restore-${a.id}`, why: why(), srLabel: a.name })
                      : O.btn({ label: 'Preis eintragen', act: 'archprice', data: { id: a.id }, key: `archprice-${a.id}`, why: why(), srLabel: a.name, popup: true })
                  }</div></li>`,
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

  // ---------- Zutaten ----------
  const ingForm = (f) => {
    const d = f.ing;
    if (d.ask)
      return `<div class="ingform" role="group" aria-labelledby="ing-ask"><p class="form__title" id="ing-ask">${esc(d.was)} entfernen?</p>
        <p class="panel__hint">Aufgenommene Bestellungen ändern sich nicht.</p>
        <div class="ingform__acts">${O.btn({ label: 'Entfernen', act: 'ingdelyes', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'ingdelno' })}</div></div>`;
    return `<div class="ingform" role="group" aria-labelledby="ing-title">
      <h3 class="form__title" id="ing-title">${d.id ? `${esc(d.was)} ändern` : 'Neue Zutat'}</h3>
      <div class="sheet__row">
        ${O.field({ id: 'ing-name', bind: 'ing:name', label: 'Name', value: d.name, error: d.errors.name, maxlength: 100 })}
        ${O.field({ id: 'ing-credit', bind: 'ing:credit', label: 'Ausgleich in €', value: d.credit, inputmode: 'decimal', error: d.errors.credit })}
      </div>
      <div class="ingform__acts">
        ${O.btn({ label: 'Zutat speichern', act: 'ingsave', kind: 'primary', why: why() })}
        ${O.btn({ label: 'Abbrechen', act: 'ingcancel' })}
        ${d.id ? O.btn({ label: 'Entfernen', act: 'ingdel', why: why() }) : ''}
      </div>
    </div>`;
  };

  const ingredientsMore = (f, i) => {
    const list = ingredientsOf(i);
    const locked = why() ?? (f.ingBusy ? 'Wird gerade gespeichert.' : f.ing ? 'Erst diese Zutat speichern oder abbrechen.' : undefined);
    const busyRow = (b) =>
      `<li class="setrow ingrow"><div class="setrow__main" tabindex="-1" data-focus-key="ing-busy"><b>${esc(b.name)}</b><span>Ausgleich ${M.euro(b.credit)}</span><span class="is-info">${esc(b.word)}</span></div></li>`;
    const row = (z) => {
      if (f.ing?.id === z.id) return `<li>${ingForm(f)}</li>`;
      if (f.ingBusy?.id === z.id) return busyRow(f.ingBusy);
      return `<li class="setrow ingrow">
        <div class="setrow__main"><b>${esc(z.name)}</b><span>Ausgleich ${M.euro(z.credit)}</span>${f.ingSaved === z.id ? '<span class="is-info">Gespeichert</span>' : ''}</div>
        <div class="setrow__acts">${O.btn({ label: 'Ändern', act: 'ingedit', data: { id: z.id }, key: `ing-edit-${z.id}`, why: locked, srLabel: z.name })}</div>
      </li>`;
    };
    const rows = [...list.map(row), f.ingBusy && !f.ingBusy.id ? busyRow(f.ingBusy) : ''].join('');
    return `<details class="more" id="ing-more" data-open="openIng"${f.openIng ? ' open' : ''}>
      <summary data-focus-key="ing-more">${I('chevron')}Zutaten (${list.length})</summary>
      <div class="more__body ings">
        ${
          i.options.length
            ? `<p class="panel__hint">Fällt eine Zutat weg und kommt ein Extra dazu, wird der Ausgleich vom Aufpreis abgezogen; nur Weglassen macht nie billiger.</p>
              <div class="ingex"><p class="ingex__title">Beispiel</p><ul>
                <li><span>Zwiebeln dazu</span><span>+${M.euro(120)}</span></li>
                <li><span>Champignons weg</span><span>−${M.euro(120)}</span></li>
                <li class="ingex__sum"><span>Aufschlag</span><span>${M.euro(0)}</span></li>
              </ul></div>`
            : '<p class="panel__hint">Ohne Extras greift der Ausgleich hier nicht.</p>'
        }
        ${rows ? `<ul class="ings__list">${rows}</ul>` : '<p class="panel__hint">Noch keine Zutaten. Die Annahme kann dann nichts weglassen.</p>'}
        ${
          f.ing && !f.ing.id
            ? ingForm(f)
            : f.ing
              ? ''
              : O.btn({ label: 'Zutat anlegen', act: 'ingnew', icon: 'plus', why: locked })
        }
      </div>
    </details>`;
  };

  // Wahlgruppen des Gerichts: je Gruppe die Optionen mit Aufpreis; anlegen, umbenennen, ändern, entfernen und von einem
  // anderen Gericht übernehmen. Ein offenes Formular zur Zeit; jedes gilt für sich ab seinem Speichern.
  const choiceText = (o) => (o.price ? `+${M.euro(o.price)}` : 'ohne Aufpreis');
  const LAST_WHY = 'Die letzte Option bleibt. Ohne Optionen erst die ganze Gruppe entfernen.';
  const choiceForm = (f, i) => {
    const d = f.ch;
    const acts = (save) =>
      `<div class="ingform__acts">${O.btn({ label: save, act: 'chsave', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'chcancel' })}</div>`;
    const group = i.choices.find((g) => g.id === d.gid);
    if (d.kind === 'askg' || d.kind === 'askc') {
      const name = d.kind === 'askg' ? group.name : group.options.find((o) => o.id === d.cid).name;
      return `<div class="ingform" role="group" aria-labelledby="ch-title" aria-describedby="ch-hint">
        <p class="form__title" id="ch-title">${esc(name)} entfernen?</p>
        <p class="panel__hint" id="ch-hint">${d.kind === 'askg' ? 'Die Annahme fragt dann nicht mehr danach.' : 'Die Annahme bietet die Option dann nicht mehr an.'} Aufgenommene Bestellungen ändern sich nicht.</p>
        <div class="ingform__acts">${O.btn({ label: 'Entfernen', act: 'chsave', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'chcancel' })}</div>
      </div>`;
    }
    if (d.kind === 'rename')
      return `<div class="ingform" role="group" aria-labelledby="ch-title">
        <h3 class="form__title" id="ch-title">${esc(group.name)} umbenennen</h3>
        ${O.field({ id: 'ch-name', bind: 'ch:name', label: 'Name der Wahlgruppe', value: d.name, error: d.errors.name, maxlength: 100 })}
        ${acts('Speichern')}
      </div>`;
    if (d.kind === 'newc' || d.kind === 'editc')
      return `<div class="ingform" role="group" aria-labelledby="ch-title">
        <h3 class="form__title" id="ch-title">${d.kind === 'newc' ? `Neue Option in ${esc(group.name)}` : `${esc(group.options.find((o) => o.id === d.cid).name)} ändern`}</h3>
        <div class="sheet__row">
          ${O.field({ id: 'ch-name', bind: 'ch:name', label: 'Name', value: d.name, error: d.errors.name, maxlength: 100 })}
          ${O.field({ id: 'ch-price', bind: 'ch:price', label: 'Aufpreis in €', value: d.price, inputmode: 'decimal', error: d.errors.price })}
        </div>
        ${acts('Option speichern')}
      </div>`;
    if (d.kind === 'copy') {
      const sources = items.filter((x) => x.id !== i.id && x.choices.length);
      const from = items.find((x) => x.id === d.from);
      return `<div class="ingform" role="group" aria-labelledby="ch-title">
        <h3 class="form__title" id="ch-title">Wahlgruppen übernehmen von</h3>
        <div class="chips" role="group" aria-label="Gericht">${sources
          .map((x) => O.pick({ label: x.name, act: 'chfrom', data: { id: x.id }, key: `chfrom-${x.id}`, on: d.from === x.id }))
          .join('')}</div>
        ${from ? `<ul class="consequences">${from.choices.map((g) => `<li>${esc(g.name)}: ${g.options.map((o) => esc(o.name)).join(', ')}</li>`).join('')}</ul>
          <p class="panel__hint">Eine Kopie: Spätere Änderungen dort ändern hier nichts.</p>` : ''}
        ${d.error ? `<p class="blocked" role="alert">${esc(d.error)}</p>` : ''}
        <div class="ingform__acts">${O.btn({ label: 'Übernehmen', act: 'chsave', kind: 'primary', why: why() ?? (from ? null : 'Erst ein Gericht wählen.') })}${O.btn({ label: 'Abbrechen', act: 'chcancel' })}</div>
      </div>`;
    }
    // Neue Gruppe: Name und mindestens eine Option; leere Zeilen zählen nicht.
    return `<div class="ingform" role="group" aria-labelledby="ch-title">
      <h3 class="form__title" id="ch-title">Neue Wahlgruppe</h3>
      ${O.field({ id: 'ch-name', bind: 'ch:name', label: 'Name der Wahlgruppe', value: d.name, error: d.errors.name, maxlength: 100, hint: 'Zum Beispiel Nudelsorte' })}
      ${d.rows
        .map(
          (r, n) => `<div class="sheet__row">
          ${O.field({ id: `ch-row-${n}`, bind: `ch:row:${n}:name`, label: `Option ${n + 1}`, value: r.name, error: d.errors[`row${n}`], maxlength: 100 })}
          ${O.field({ id: `ch-rowp-${n}`, bind: `ch:row:${n}:price`, label: 'Aufpreis in €', value: r.price, inputmode: 'decimal', error: d.errors[`rowp${n}`] })}
        </div>`,
        )
        .join('')}
      ${d.errors.form ? `<p class="blocked" role="alert">${esc(d.errors.form)}</p>` : ''}
      <div>${O.btn({ label: 'Weitere Option', act: 'chrow', icon: 'plus', why: d.rows.length >= MAX_CHOICES ? `Höchstens ${MAX_CHOICES} Optionen je Gruppe.` : null })}</div>
      ${acts('Gruppe speichern')}
    </div>`;
  };
  const choicesMore = (f, i) => {
    const d = f.ch;
    const locked = why() ?? (d || f.ing ? 'Erst dieses Formular speichern oder abbrechen.' : undefined);
    const otherWithGroups = items.some((x) => x.id !== i.id && x.choices.length);
    const group = (g) => {
      if (d?.gid === g.id && (d.kind === 'rename' || d.kind === 'askg')) return `<div class="sheet__group">${choiceForm(f, i)}</div>`;
      const last = g.options.length === 1;
      return `<div class="sheet__group" role="group" aria-labelledby="chg-${g.id}">
        <div class="extra__head">
          <h3 id="chg-${g.id}">${esc(g.name)}</h3>
          <div class="setrow__acts">
            ${O.btn({ label: 'Umbenennen', act: 'chren', data: { gid: g.id }, key: `chren-${g.id}`, why: locked, srLabel: g.name })}
            ${O.btn({ label: 'Entfernen', act: 'chdelg', data: { gid: g.id }, key: `chdelg-${g.id}`, why: locked, srLabel: g.name })}
          </div>
        </div>
        <ul class="ings__list">${g.options
          .map((o) =>
            d?.cid === o.id
              ? `<li>${choiceForm(f, i)}</li>`
              : `<li class="setrow ingrow choicerow">
            <div class="setrow__main"><b>${esc(o.name)}</b><span>${choiceText(o)}</span></div>
            <div class="setrow__acts">
              ${O.btn({ label: 'Ändern', act: 'chedit', data: { gid: g.id, cid: o.id }, key: `chedit-${o.id}`, why: locked, srLabel: o.name })}
              ${O.btn({ label: 'Entfernen', act: 'chdelc', data: { gid: g.id, cid: o.id }, key: `chdelc-${o.id}`, why: locked ?? (last ? LAST_WHY : null), srLabel: o.name })}
            </div>
          </li>`,
          )
          .join('')}</ul>
        ${d?.kind === 'newc' && d.gid === g.id ? choiceForm(f, i) : O.btn({ label: 'Option anlegen', act: 'chnewc', data: { gid: g.id }, key: `chnewc-${g.id}`, icon: 'plus', why: locked ?? (g.options.length >= MAX_CHOICES ? `Höchstens ${MAX_CHOICES} Optionen je Gruppe.` : null), srLabel: g.name })}
      </div>`;
    };
    const full = i.choices.length >= MAX_GROUPS ? `Höchstens ${MAX_GROUPS} Wahlgruppen je Gericht.` : null;
    return `<details class="more" id="ch-more" data-open="openChoices"${f.openChoices ? ' open' : ''}>
      <summary data-focus-key="ch-more">${I('chevron')}Pflicht-Auswahl (${i.choices.length})</summary>
      <div class="more__body ings">
        <p class="panel__hint">Die Annahme muss je Gruppe genau eine Option wählen. Der Aufpreis gilt pauschal, in jeder Größe.</p>
        ${i.choices.length ? '' : '<p class="panel__hint">Noch keine Wahlgruppe. Die Annahme wählt dann nichts aus.</p>'}
        ${i.choices.map(group).join('')}
        ${d?.kind === 'new' || d?.kind === 'copy' ? choiceForm(f, i) : ''}
        ${d?.kind === 'new' || d?.kind === 'copy' ? '' : `<div class="ingform__acts">
          ${O.btn({ label: 'Wahlgruppe anlegen', act: 'chnew', icon: 'plus', why: locked ?? full })}
          ${otherWithGroups ? O.btn({ label: 'Übernehmen von …', act: 'chcopy', why: locked ?? full }) : ''}
        </div>`}
      </div>
    </details>`;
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
    const single = singleOf(i);
    const sizes = single ? [{ name: '' }] : sizesOf(i.cat);
    // Solange die Kategorie wechselt, gelten die Preise der alten Größen; ändern erst danach.
    const moving = f.cat !== i.cat;
    const target = cats.find((c) => c.id === f.cat);
    const priceSizeChips =
      single && !moving && sizesOf(i.cat).length
        ? `<div class="sheet__group">
            <h3 id="psize-title">Preis gilt für</h3>
            <div class="chips" role="group" aria-labelledby="psize-title">${[{ name: null, label: 'Alle Größen' }, ...sizesOf(i.cat).map((z) => ({ name: z.name, label: z.name }))]
              .map((z) => O.pick({ label: z.label, act: 'pricesize', data: { key: z.name ?? '' }, key: `psize-${z.name ?? 'all'}`, on: f.priceSize === z.name }))
              .join('')}</div>
            <p class="panel__hint">${f.priceSize ? `Gilt dann nur für ${esc(f.priceSize)}. Die anderen Größen sind erst bestellbar, wenn sie einen Preis haben.` : 'Ein Preis für alle Größen. Für Preise je Größe hier eine Größe wählen.'}</p>
          </div>`
        : '';
    const moveQuestion = f.move
      ? `<div class="ingform" role="group" aria-labelledby="move-title" aria-describedby="move-hint">
          <p class="form__title" id="move-title">Nach ${esc(target.name)} wechseln?</p>
          <ul class="consequences">
            ${f.move.goes.map(([from]) => `<li>Geht mit: ${esc(from)}, ${M.euro(i.variants.find((v) => v.name === from).price)}</li>`).join('')}
            ${f.move.drops.map((n) => `<li>Fällt weg: ${esc(n)}, ${M.euro(i.variants.find((v) => v.name === n).price)}</li>`).join('')}
          </ul>
          <p class="panel__hint" id="move-hint">${esc(target.name)} hat dafür keine Größe. Der Preis wird entfernt; aufgenommene Bestellungen behalten ihn.</p>
          <div class="ingform__acts">${O.btn({ label: 'Wechseln, Preis entfernen', act: 'moveyes', kind: 'primary', why: why() })}${O.btn({ label: 'Abbrechen', act: 'moveno' })}</div>
        </div>`
      : '';
    const detailsMore = `<details class="more" data-open="openDetails"${f.openDetails ? ' open' : ''}>
        <summary>${I('chevron')}Name, Nummer und Kategorie</summary>
        <div class="more__body">
          <h3 class="form__title" id="move-cat">Kategorie</h3>
          <div class="chips" role="group" aria-labelledby="move-cat">${cats
            .map((c) => O.pick({ label: c.name, act: 'movecat', data: { key: c.id }, key: `movecat-${c.id}`, on: f.cat === c.id, why: f.move ? 'Erst die Rückfrage beantworten.' : null }))
            .join('')}</div>
          ${moveQuestion}
        </div>
      </details>`;
    // Für eine Größe, die einen Preis bekommt, braucht jedes Extra seinen Aufpreis (sonst nicht bestellbar).
    const fresh = sizes.filter((z) => z.name && !i.variants.some((v) => v.name === z.name) && (f.prices[z.name] ?? '').trim());
    return O.sheet({
      title: i.name,
      sub: `Nummer ${esc(i.no)} · ${esc(cats.find((c) => c.id === i.cat)?.name ?? '')} ${O.gap('Name, Nummer und Kategorie lassen sich laut updateMenuItem noch nicht ändern; alle Pflege-Befehle sind im Kern gebaut, aber ohne Route.')}`,
      body: `
        <div class="sheet__group">
          <h3>${single ? 'Preis' : 'Preis je Größe'}</h3>
          <div class="sheet__row">${sizes
            .map((z) =>
              O.field({
                id: `price-${z.name || 'std'}`,
                bind: `price:${z.name}`,
                label: `${z.name ? `${z.name[0].toUpperCase()}${z.name.slice(1)} ` : ''}in €`,
                value: f.prices[z.name],
                inputmode: 'decimal',
                error: f.errors[`price:${z.name}`],
                readonly: moving,
                describedBy: moving ? 'move-lock' : undefined,
              }),
            )
            .join('')}</div>
          ${moving ? `<p class="panel__hint" id="move-lock">Die Preise ändern sich erst nach dem Wechsel nach ${esc(target.name)}.</p>` : ''}
          ${
            fresh.length && i.options.length
              ? fresh
                  .map(
                    (z) => `<div class="sheet__group" role="group" aria-labelledby="fresh-${z.name}"><h3 id="fresh-${z.name}">Aufpreise ${esc(z.name)}</h3><div class="sheet__row">${i.options
                      .map((o) =>
                        O.field({
                          id: `fx-${o.id}-${z.name}`,
                          bind: `extra:${o.id}|${z.name}`,
                          label: `${o.name} in €`,
                          value: f.extras[`${o.id}|${z.name}`],
                          inputmode: 'decimal',
                          error: f.errors[`extra:${o.id}|${z.name}`],
                        }),
                      )
                      .join('')}</div></div>`,
                  )
                  .join('')
              : ''
          }
          <p class="panel__hint">${single ? '' : 'Leer heißt: in dieser Größe nicht bestellbar. '}Gilt ab dem Speichern. Aufgenommene Bestellungen behalten ihren Preis.</p>
          ${f.errors.form ? `<p class="blocked" role="alert">${esc(f.errors.form)}</p>` : ''}
        </div>
        ${priceSizeChips}
        ${detailsMore}
        ${
          i.options.length
            ? `<details class="more" data-open="openExtras"${f.openExtras ? ' open' : ''}>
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
        ${choicesMore(f, i)}
        ${ingredientsMore(f, i)}
        <details class="more" data-open="openLegal"${f.openLegal ? ' open' : ''}>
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
      // Solange eine Zutat oder eine Wahlgruppe offen ist, gibt es genau ein Speichern: das des Formulars.
      actions: f.ing || f.ch || f.move ? '' : `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Speichern', act: 'save', kind: 'primary', big: true, why: why() })}`,
    });
  };

  // Abgenommenes Gericht ohne Preis: erst Preise (je Größe der Kategorie oder ein Preis) mit den Aufpreisen seiner
  // aktiven Extras, dann zurück auf die Karte.
  const archPriceSheet = () => {
    const f = ui.sheet;
    const a = archived.find((x) => x.id === f.id);
    const sizes = sizesOf(a.cat).length ? sizesOf(a.cat) : [{ name: '' }];
    const options = a.options ?? [];
    const filled = sizes.filter((z) => (f.prices[z.name] ?? '').trim());
    return O.sheet({
      title: `Preis für ${a.name}`,
      body: `
        <div class="sheet__group">
          <h3>${sizes[0].name ? 'Preis je Größe' : 'Preis'}</h3>
          <div class="sheet__row">${sizes
            .map((z) =>
              O.field({ id: `ap-${z.name || 'std'}`, bind: `ap:${z.name}`, label: z.name ? `${z.name[0].toUpperCase()}${z.name.slice(1)} in €` : 'Preis in €', value: f.prices[z.name], inputmode: 'decimal', error: f.errors[`ap:${z.name}`] }),
            )
            .join('')}</div>
          ${options.length && filled.length
            ? filled
                .map(
                  (z) => `<div class="sheet__group" role="group" aria-labelledby="apx-${z.name || 'std'}"><h3 id="apx-${z.name || 'std'}">Aufpreise${z.name ? ` ${esc(z.name)}` : ''}</h3><div class="sheet__row">${options
                    .map((o) => O.field({ id: `apx-${o.id}-${z.name || 'std'}`, bind: `apx:${o.id}|${z.name}`, label: `${o.name} in €`, value: f.extras[`${o.id}|${z.name}`], inputmode: 'decimal', error: f.errors[`apx:${o.id}|${z.name}`] }))
                    .join('')}</div></div>`,
                )
                .join('')
            : ''}
          <p class="panel__hint">${sizes[0].name ? 'Leer heißt: in dieser Größe nicht bestellbar; mindestens ein Preis. ' : ''}Danach ist ${esc(a.name)} wieder auf der Karte.</p>
          ${f.errors.form ? `<p class="blocked" role="alert">${esc(f.errors.form)}</p>` : ''}
        </div>`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Speichern und zurückholen', act: 'archpricesave', kind: 'primary', big: true, why: why() })}`,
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
          <div class="chips" role="group" aria-labelledby="new-cat">${cats
            .map((c) => O.pick({ label: c.name, act: 'newcat', data: { key: c.id }, key: `newcat-${c.id}`, on: f.cat === c.id }))
            .join('')}</div>
        </div>
        ${O.field({ id: 'new-no', bind: 'no', label: 'Nummer', opt: true, value: f.no, error: f.errors.no, maxlength: 16 })}
        <div class="sheet__group">
          <h3>${sizesOf(f.cat).length ? 'Preis je Größe' : 'Preis'}</h3>
          <div class="sheet__row">${(sizesOf(f.cat).length ? sizesOf(f.cat) : [{ name: '' }])
            .map((z) =>
              O.field({
                id: `np-${z.name || 'std'}`,
                bind: `np:${z.name}`,
                label: z.name ? `${z.name[0].toUpperCase()}${z.name.slice(1)} in €` : 'Preis in €',
                value: f.prices[z.name],
                inputmode: 'decimal',
                error: f.errors[`np:${z.name}`],
              }),
            )
            .join('')}</div>
          <p class="panel__hint">${sizesOf(f.cat).length ? 'Größen legt die Kategorie fest. Leer heißt: in dieser Größe nicht bestellbar; mindestens ein Preis.' : 'Größen legt die Kategorie fest; diese hat keine.'}</p>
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
                <div class="panel__acts">${O.btn({ label: 'Kategorien', act: 'cats', icon: 'list', popup: true })}${O.btn({ label: 'Neuer Artikel', act: 'new', kind: 'primary', icon: 'plus', why: why(), popup: true })}</div>
              </div>
              <div class="chips" role="group" aria-label="Kategorie">${[{ id: 'all', name: 'Alle' }, ...cats]
                .map((c) => O.pick({ label: c.name, act: 'cat', data: { key: c.id }, key: `cat-${c.id}`, on: ui.cat === c.id }))
                .join('')}</div>
            </section>`
      }
      ${ui.empty ? `<div class="panel__acts">${O.btn({ label: 'Kategorien', act: 'cats', icon: 'list', popup: true })}${O.btn({ label: 'Neuer Artikel', act: 'new', kind: 'primary', icon: 'plus', why: why(), popup: true })}</div>` : ''}
      <div class="page__lanes">${list()}</div>
      ${archivePanel()}
    </main>
    ${ui.sheet?.kind === 'edit' ? editSheet() : ui.sheet?.kind === 'new' ? newSheet() : ui.sheet?.kind === 'cats' ? catSheet() : ui.sheet?.kind === 'sizes' ? sizeSheet() : ui.sheet?.kind === 'archprice' ? archPriceSheet() : ''}`;
  };

  const AMOUNT = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';
  // Leer heißt bei Größen: nicht bestellbar. Mindestens ein Preis bleibt; eine neue Größe braucht die Aufpreise.
  const validateEdit = (f, i) => {
    const errors = {};
    const sizes = singleOf(i) ? [{ name: '' }] : sizesOf(i.cat);
    const filled = sizes.filter((z) => (f.prices[z.name] ?? '').trim());
    for (const z of sizes) {
      const text = (f.prices[z.name] ?? '').trim();
      if ((text || singleOf(i)) && O.cents(text) === null) errors[`price:${z.name}`] = AMOUNT;
      if (text && z.name && !i.variants.some((v) => v.name === z.name))
        for (const o of i.options)
          if (O.cents(f.extras[`${o.id}|${z.name}`]) === null) errors[`extra:${o.id}|${z.name}`] = 'Bitte den Aufpreis eingeben, auch 0,00.';
    }
    if (!filled.length) errors.form = 'Mindestens ein Preis muss bleiben. Zum Ausblenden „Von der Karte nehmen“.';
    return errors;
  };
  const commitEdit = (f, i) => {
    const sizes = singleOf(i) ? [{ name: '' }] : sizesOf(i.cat);
    i.variants = sizes
      .filter((z) => (f.prices[z.name] ?? '').trim())
      .map((z) => ({ name: z.name, price: O.cents(f.prices[z.name]) }));
    for (const o of i.options)
      for (const z of sizes) {
        const c = O.cents(f.extras[`${o.id}|${z.name}`]);
        if (c !== null) o.price[z.name] = c;
      }
    i.tax = f.tax;
    i.allergens = [...f.allergens];
  };

  // Wechsel der Kategorie nach der Rückfrage (oder ohne, wenn nichts wegfällt): Gleichnamige Größen nehmen ihren Preis mit.
  const moveNow = (f, i) => {
    const to = cats.find((c) => c.id === f.cat);
    const goes = f.move?.goes ?? i.variants.map((v) => [v.name, v.name]);
    if (!singleOf(i)) i.variants = i.variants.filter((v) => goes.some(([n]) => n === v.name)).map((v) => ({ ...v, name: goes.find(([n]) => n === v.name)[1] }));
    i.cat = f.cat;
    const back = f.back;
    ui.sheet = null;
    app.toast(f.move ? `${i.name} ist jetzt in ${to.name}; ${f.move.drops.join(', ')} entfernt. Gilt ab dem nächsten Anruf.` : `${i.name} ist jetzt in ${to.name}. Gilt ab dem nächsten Anruf.`);
    return back;
  };

  // Zutaten gelten einzeln ab dem Speichern; das Blatt darf inzwischen zu sein, der Stand bleibt trotzdem richtig.
  const ingFinish = (f, commit, msg, focusKey) => {
    setTimeout(() => {
      commit();
      f.ingBusy = null;
      app.toast(msg);
      app.paint(document.activeElement?.dataset?.focusKey === 'ing-busy' ? focusKey : undefined);
    }, SAVE_MS);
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
      if (key === 'catnew') {
        f.newName = value;
        return;
      }
      if (key === 'sznew') {
        f.newName = value;
        return;
      }
      if (key === 'szren') {
        f.rename.name = value;
        return;
      }
      if (key === 'catren') {
        f.rename.name = value;
        return;
      }
      if (key.startsWith('ing:')) {
        f.ing[key.slice(4)] = value;
        return;
      }
      if (key.startsWith('ch:row:')) {
        const [, , n, part] = key.split(':');
        f.ch.rows[Number(n)][part] = value;
        return;
      }
      if (key.startsWith('ch:')) {
        f.ch[key.slice(3)] = value;
        return;
      }
      if (key.startsWith('price:')) f.prices[key.slice(6)] = value;
      else if (key.startsWith('extra:')) {
        f.extras[key.slice(6)] = value;
        f.openExtras = true;
      }
      else if (key.startsWith('np:')) f.prices[key.slice(3)] = value;
      else if (key.startsWith('apx:')) f.extras[key.slice(4)] = value;
      else if (key.startsWith('ap:')) f.prices[key.slice(3)] = value;
      else f[key] = value;
    },
    acts: {
      sizes({ id }) {
        ui.sheet = { kind: 'sizes', back: `sizes-${id}`, cat: id, newName: '', newError: null, rename: null, ask: null, full: null };
        return 'sheetclose';
      },
      sznew() {
        const f = ui.sheet;
        const c = cats.find((x) => x.id === f.cat);
        const name = f.newName.trim().replace(/\s+/g, ' ');
        const twin = c.sizes.find((z) => sameCat(z.name, name));
        f.newError = !name ? 'Bitte einen Namen eingeben.' : twin ? `${twin.name} gibt es in ${c.name} schon.` : null;
        if (f.newError) return 'sz-new';
        c.sizes.push({ id: `${c.id}-${Date.now()}`, name });
        f.newName = '';
        app.toast(`${name} angelegt. Bestellbar, sobald ein Gericht dafür einen Preis hat.`);
        return 'sz-new';
      },
      szmove({ id, dir }) {
        const c = cats.find((x) => x.id === ui.sheet.cat);
        const from = c.sizes.findIndex((z) => z.id === id);
        const to = dir === 'up' ? from - 1 : from + 1;
        const [z] = c.sizes.splice(from, 1);
        c.sizes.splice(to, 0, z);
        app.toast(`${z.name} steht jetzt an Platz ${to + 1}.`);
        const edge = dir === 'up' ? to === 0 : to === c.sizes.length - 1;
        return `sz${edge ? (dir === 'up' ? 'down' : 'up') : dir}-${id}`;
      },
      szren({ id }) {
        const z = cats.find((x) => x.id === ui.sheet.cat).sizes.find((x) => x.id === id);
        ui.sheet.rename = { id, name: z.name, error: null };
        return 'sz-ren';
      },
      szrencancel() {
        const id = ui.sheet.rename.id;
        ui.sheet.rename = null;
        return `szren-${id}`;
      },
      szrensave() {
        const f = ui.sheet;
        const c = cats.find((x) => x.id === f.cat);
        const name = f.rename.name.trim().replace(/\s+/g, ' ');
        const twin = c.sizes.find((z) => z.id !== f.rename.id && sameCat(z.name, name));
        f.rename.error = !name ? 'Bitte einen Namen eingeben.' : twin ? `${twin.name} gibt es in ${c.name} schon.` : null;
        if (f.rename.error) return 'sz-ren';
        const z = c.sizes.find((x) => x.id === f.rename.id);
        for (const i of items.filter((x) => x.cat === c.id)) for (const v of i.variants) if (v.name === z.name) v.name = name;
        z.name = name;
        f.rename = null;
        app.toast(`Größe heißt jetzt ${name}.`);
        return `szren-${z.id}`;
      },
      szdel({ id }) {
        ui.sheet.ask = id;
        return 'szdelno';
      },
      szdelno() {
        const id = ui.sheet.ask;
        ui.sheet.ask = null;
        return `szdel-${id}`;
      },
      szdelyes() {
        const f = ui.sheet;
        const c = cats.find((x) => x.id === f.cat);
        const k = c.sizes.findIndex((z) => z.id === f.ask);
        const [z] = c.sizes.splice(k, 1);
        for (const i of items.filter((x) => x.cat === c.id)) i.variants = i.variants.filter((v) => v.name !== z.name);
        f.ask = null;
        app.toast(`${z.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`);
        const next = c.sizes[k] ?? c.sizes[k - 1];
        return next ? `szren-${next.id}` : 'sz-new';
      },
      cats() {
        ui.sheet = catDraft();
        return 'sheetclose';
      },
      catmove({ id, dir }) {
        const from = cats.findIndex((c) => c.id === id);
        moveCat(id, dir === 'up' ? from - 1 : from + 1);
        ui.sheet.full = null;
        // Der Knopf wandert mit der Zeile; am Rand bleibt der Fokus auf dem anderen Pfeil.
        const at = cats.findIndex((c) => c.id === id);
        const edge = dir === 'up' ? at === 0 : at === cats.length - 1;
        return `cat${edge ? (dir === 'up' ? 'down' : 'up') : dir}-${id}`;
      },
      catnew() {
        const f = ui.sheet;
        const name = f.newName.trim().replace(/\s+/g, ' ');
        const twin = cats.find((c) => sameCat(c.name, name));
        f.newError = !name ? 'Bitte einen Namen eingeben.' : twin ? `${twin.name} gibt es schon.` : null;
        if (f.newError) return 'cat-new';
        const id = `k${Date.now()}`;
        cats.push({ id, name });
        f.newName = '';
        app.toast(`${name} angelegt. Neue Artikel können jetzt hinein.`);
        // Der Fokus bleibt im Feld: So lassen sich mehrere Kategorien hintereinander anlegen.
        return 'cat-new';
      },
      catren({ id }) {
        const c = cats.find((x) => x.id === id);
        ui.sheet.rename = { id, name: c.name, error: null };
        ui.sheet.full = null;
        return 'cat-ren';
      },
      catrencancel() {
        const id = ui.sheet.rename.id;
        ui.sheet.rename = null;
        return `catren-${id}`;
      },
      catrensave() {
        const f = ui.sheet;
        const name = f.rename.name.trim().replace(/\s+/g, ' ');
        const twin = cats.find((c) => c.id !== f.rename.id && sameCat(c.name, name));
        f.rename.error = !name ? 'Bitte einen Namen eingeben.' : twin ? `${twin.name} gibt es schon.` : null;
        if (f.rename.error) return 'cat-ren';
        const c = cats.find((x) => x.id === f.rename.id);
        c.name = name;
        f.rename = null;
        app.toast(`Kategorie heißt jetzt ${name}.`);
        return `catren-${c.id}`;
      },
      catdel({ id }) {
        ui.sheet.ask = id;
        ui.sheet.full = null;
        return 'catdelno';
      },
      catdelno() {
        const id = ui.sheet.ask;
        ui.sheet.ask = null;
        return `catdel-${id}`;
      },
      catdelyes() {
        const f = ui.sheet;
        const k = cats.findIndex((c) => c.id === f.ask);
        const [c] = cats.splice(k, 1);
        f.ask = null;
        if (ui.cat === c.id) ui.cat = 'all';
        app.toast(`${c.name} entfernt.`);
        // Fokus auf die nachrückende Zeile (sonst die davor); ins Feld nur ohne Liste, dort ginge die Tastatur auf.
        const next = cats[k] ?? cats[k - 1];
        return next ? `catren-${next.id}` : 'cat-new';
      },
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
        if (f.cat !== i.cat) {
          // Im Produkt nennt der Server, welche Preise wegfielen; hier stellvertretend der gleiche Name.
          const to = sizesOf(f.cat);
          const twin = (v) => to.find((z) => z.name.toLowerCase() === v.name.toLowerCase());
          const goes = i.variants.filter((v) => v.name && twin(v)).map((v) => [v.name, twin(v).name]);
          const drops = singleOf(i) ? [] : i.variants.filter((v) => !goes.some(([n]) => n === v.name)).map((v) => v.name);
          const toName = cats.find((c) => c.id === f.cat).name;
          if (!singleOf(i) && !to.length) {
            f.errors = { form: `${toName} hat keine Größen. Ein Gericht mit Preisen je Größe kann dort nicht hin.` };
            return 'save';
          }
          if (!singleOf(i) && !goes.length) {
            f.errors = { form: `${toName} hat keine dieser Größen; ${i.name} stünde ohne Preis auf der Karte.` };
            return 'save';
          }
          if (drops.length) {
            f.move = { goes, drops };
            f.openDetails = true;
            return 'moveyes';
          }
          return moveNow(f, i);
        }
        if (f.priceSize) {
          i.variants = [{ name: f.priceSize, price: O.cents(f.prices['']) ?? i.variants[0].price }];
          const back = f.back;
          ui.sheet = null;
          app.toast(`${i.name}: Der Preis gilt jetzt für ${f.priceSize}. Gilt ab dem nächsten Anruf.`);
          return back;
        }
        f.errors = validateEdit(f, i);
        const first = Object.keys(f.errors)[0];
        if (first === 'form') return 'save';
        if (first?.startsWith('extra:')) { const [o, z] = first.slice(6).split('|'); return `fx-${o}-${z}`; }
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
      chnew() {
        ui.sheet.ch = chNew();
        return 'ch-name';
      },
      chrow() {
        ui.sheet.ch.rows.push(choiceRow());
        return `ch-row-${ui.sheet.ch.rows.length - 1}`;
      },
      chcopy() {
        ui.sheet.ch = { kind: 'copy', from: null, error: null };
        const first = items.find((x) => x.id !== ui.sheet.id && x.choices.length);
        return `chfrom-${first.id}`;
      },
      chfrom({ id, focusKey }) {
        ui.sheet.ch.from = id;
        ui.sheet.ch.error = null;
        return focusKey;
      },
      chren({ gid }) {
        const g = items.find((x) => x.id === ui.sheet.id).choices.find((x) => x.id === gid);
        ui.sheet.ch = { kind: 'rename', gid, name: g.name, errors: {} };
        return 'ch-name';
      },
      chdelg({ gid }) {
        ui.sheet.ch = { kind: 'askg', gid };
        return 'chcancel';
      },
      chnewc({ gid }) {
        ui.sheet.ch = { kind: 'newc', gid, name: '', price: '0,00', errors: {} };
        return 'ch-name';
      },
      chedit({ gid, cid }) {
        const o = items.find((x) => x.id === ui.sheet.id).choices.find((x) => x.id === gid).options.find((x) => x.id === cid);
        ui.sheet.ch = { kind: 'editc', gid, cid, name: o.name, price: O.euroInput(o.price), errors: {} };
        return 'ch-name';
      },
      chdelc({ gid, cid }) {
        ui.sheet.ch = { kind: 'askc', gid, cid };
        return 'chcancel';
      },
      chcancel() {
        const d = ui.sheet.ch;
        ui.sheet.ch = null;
        return { new: 'chnew', copy: 'chnew', rename: `chren-${d.gid}`, askg: `chdelg-${d.gid}`, newc: `chnewc-${d.gid}`, editc: `chedit-${d.cid}`, askc: `chdelc-${d.cid}` }[d.kind];
      },
      chsave() {
        const f = ui.sheet;
        const d = f.ch;
        const i = items.find((x) => x.id === f.id);
        const g = i.choices.find((x) => x.id === d.gid);
        const done = (msg, key) => {
          f.ch = null;
          app.toast(`${msg} Gilt ab sofort für neue Bestellungen.`);
          return key;
        };
        if (d.kind === 'askg') {
          i.choices = i.choices.filter((x) => x.id !== g.id);
          return done(`${g.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`, 'chnew');
        }
        if (d.kind === 'askc') {
          const o = g.options.find((x) => x.id === d.cid);
          g.options = g.options.filter((x) => x.id !== d.cid);
          return done(`${o.name} entfernt.`, `chnewc-${g.id}`);
        }
        if (d.kind === 'copy') {
          const from = items.find((x) => x.id === d.from);
          const twin = from.choices.find((c) => i.choices.some((x) => sameName(x.name, c.name)));
          if (twin) {
            d.error = `${twin.name} gibt es bei diesem Gericht schon. Erst hier umbenennen oder entfernen, dann übernehmen.`;
            return 'chsave';
          }
          if (i.choices.length + from.choices.length > MAX_GROUPS) {
            d.error = `Höchstens ${MAX_GROUPS} Wahlgruppen je Gericht.`;
            return 'chsave';
          }
          const stamp = Date.now();
          i.choices.push(...from.choices.map((c) => ({ ...c, id: `${c.id}-${stamp}`, options: c.options.map((o) => ({ ...o, id: `${o.id}-${stamp}` })) })));
          return done(`${from.choices.map((c) => c.name).join(', ')} von ${from.name} übernommen.`, 'chnew');
        }
        const name = d.name.trim();
        d.errors = {};
        if (d.kind === 'rename') {
          const twin = i.choices.find((x) => x.id !== g.id && sameName(x.name, name));
          if (!name) d.errors.name = 'Bitte einen Namen eingeben.';
          else if (twin) d.errors.name = `${twin.name} gibt es bei diesem Gericht schon.`;
          if (d.errors.name) return 'ch-name';
          g.name = name;
          return done(`Wahlgruppe heißt jetzt ${name}.`, `chren-${g.id}`);
        }
        if (d.kind === 'newc' || d.kind === 'editc') {
          const twin = g.options.find((x) => x.id !== d.cid && sameName(x.name, name));
          const price = O.cents(d.price);
          if (!name) d.errors.name = 'Bitte einen Namen eingeben.';
          else if (twin) d.errors.name = `${twin.name} gibt es in ${g.name} schon.`;
          if (price === null) d.errors.price = 'Bitte den Aufpreis eingeben, auch 0,00.';
          if (d.errors.name) return 'ch-name';
          if (d.errors.price) return 'ch-price';
          if (d.kind === 'newc') {
            const id = `c${Date.now()}`;
            g.options.push({ id, name, price });
            return done(`${name} angelegt.`, `chedit-${id}`);
          }
          Object.assign(g.options.find((x) => x.id === d.cid), { name, price });
          return done(`${name} gespeichert.`, `chedit-${d.cid}`);
        }
        // Neue Gruppe
        const rows = d.rows.map((r, n) => ({ name: r.name.trim(), price: O.cents(r.price), n }));
        const used = rows.filter((r) => r.name);
        if (!name) d.errors.name = 'Bitte einen Namen eingeben.';
        else if (i.choices.some((x) => sameName(x.name, name))) d.errors.name = `${name} gibt es bei diesem Gericht schon.`;
        for (const r of used) {
          if (used.some((o) => o.n < r.n && sameName(o.name, r.name))) d.errors[`row${r.n}`] = `${r.name} steht schon darüber.`;
          if (r.price === null) d.errors[`rowp${r.n}`] = 'Bitte den Aufpreis eingeben, auch 0,00.';
        }
        // Ein Aufpreis ohne Namen ist eine angefangene Zeile: nicht still verwerfen.
        for (const r of rows) if (!r.name && r.price !== 0 && d.rows[r.n].price.trim()) d.errors[`row${r.n}`] = 'Bitte einen Namen eingeben.';
        if (!used.length) d.errors.form = 'Mindestens eine Option eintragen.';
        const first = Object.keys(d.errors)[0];
        if (first) return first === 'name' ? 'ch-name' : first === 'form' ? 'ch-row-0' : first.startsWith('rowp') ? `ch-rowp-${first.slice(4)}` : `ch-row-${first.slice(3)}`;
        const id = `g${Date.now()}`;
        i.choices.push({ id, name, options: used.map((r) => ({ id: `${id}-${r.n}`, name: r.name, price: r.price })) });
        return done(`${name} angelegt.`, `chren-${id}`);
      },
      ingnew() {
        const f = ui.sheet;
        f.openIng = true;
        f.ingSaved = null;
        f.ing = ingDraft();
        return 'ing-name';
      },
      ingedit({ id }) {
        const f = ui.sheet;
        const i = items.find((x) => x.id === f.id);
        f.openIng = true;
        f.ingSaved = null;
        f.ing = ingDraft(ingredientsOf(i).find((z) => z.id === id));
        return 'ing-name';
      },
      ingcancel() {
        const f = ui.sheet;
        const back = f.ing.id ? `ing-edit-${f.ing.id}` : 'ingnew';
        f.ing = null;
        return back;
      },
      ingsave() {
        const f = ui.sheet;
        const d = f.ing;
        const i = items.find((x) => x.id === f.id);
        const list = ingredientsOf(i);
        const name = d.name.trim();
        const credit = O.cents(d.credit);
        const errors = {};
        const twin = list.find((z) => z.id !== d.id && sameName(z.name, name));
        if (!name) errors.name = 'Bitte einen Namen eingeben.';
        else if (twin) errors.name = `${twin.name} gibt es bei diesem Gericht schon.`;
        if (credit === null) errors.credit = CREDIT_ERROR;
        d.errors = errors;
        if (errors.name) return 'ing-name';
        if (errors.credit) return 'ing-credit';
        const isNew = !d.id;
        const id = d.id ?? `z${Date.now()}`;
        f.ingBusy = { id: d.id, name, credit, word: 'Wird gespeichert' };
        f.ing = null;
        app.say('Wird gespeichert');
        ingFinish(
          f,
          () => {
            if (isNew) list.push({ id, name, credit });
            else Object.assign(list.find((z) => z.id === id), { name, credit });
            f.ingSaved = id;
          },
          `${name} ${isNew ? 'angelegt' : 'gespeichert'}. Gilt ab sofort für neue Bestellungen.`,
          `ing-edit-${id}`,
        );
        return 'ing-busy';
      },
      ingdel() {
        ui.sheet.ing.ask = true;
        return 'ingdelyes';
      },
      ingdelno() {
        ui.sheet.ing.ask = false;
        return 'ingdel';
      },
      ingdelyes() {
        const f = ui.sheet;
        const d = f.ing;
        const i = items.find((x) => x.id === f.id);
        const z = ingredientsOf(i).find((x) => x.id === d.id);
        f.ingBusy = { id: d.id, name: z.name, credit: z.credit, word: 'Wird entfernt' };
        f.ing = null;
        app.say('Wird entfernt');
        ingFinish(
          f,
          () => {
            i.ingredients = i.ingredients.filter((x) => x.id !== z.id);
          },
          `${z.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`,
          'ingnew',
        );
        return 'ing-busy';
      },
      archiveask() {
        ui.sheet.archive = true;
        return 'sheetclose';
      },
      movecat({ key, focusKey }) {
        ui.sheet.cat = key;
        ui.sheet.openDetails = true;
        ui.sheet.errors = {};
        return focusKey;
      },
      moveno() {
        const f = ui.sheet;
        f.cat = items.find((x) => x.id === f.id).cat;
        f.move = null;
        return `movecat-${f.cat}`;
      },
      moveyes() {
        const f = ui.sheet;
        return moveNow(f, items.find((x) => x.id === f.id));
      },
      pricesize({ key, focusKey }) {
        ui.sheet.priceSize = key || null;
        return focusKey;
      },
      archprice({ id }) {
        ui.sheet = archPriceDraft(id);
        return 'sheetclose';
      },
      archpricesave() {
        const f = ui.sheet;
        const a = archived.find((x) => x.id === f.id);
        const sizes = sizesOf(a.cat).length ? sizesOf(a.cat) : [{ name: '' }];
        const filled = sizes.filter((z) => (f.prices[z.name] ?? '').trim());
        const errors = {};
        if (!filled.length) errors.form = 'Bitte mindestens einen Preis eintragen.';
        for (const z of filled) {
          if (O.cents(f.prices[z.name]) === null) errors[`ap:${z.name}`] = AMOUNT;
          for (const o of a.options ?? []) if (O.cents(f.extras[`${o.id}|${z.name}`]) === null) errors[`apx:${o.id}|${z.name}`] = 'Bitte den Aufpreis eingeben, auch 0,00.';
        }
        f.errors = errors;
        const first = Object.keys(errors)[0];
        if (first) return first === 'form' ? 'archpricesave' : first.startsWith('apx:') ? `apx-${first.slice(4).replace('|', '-') || 'std'}` : `ap-${first.slice(3) || 'std'}`;
        archived.splice(archived.findIndex((x) => x.id === f.id), 1);
        items.push({ tax: 'reduced', allergens: [], ingredients: [], choices: [], base: [], ...a, variants: filled.map((z) => ({ name: z.name, price: O.cents(f.prices[z.name]) })), options: [], available: true });
        ui.sheet = null;
        app.toast(`${a.name} hat einen Preis und ist wieder auf der Karte.`);
        return 'archtoggle';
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
      create() {
        const f = ui.sheet;
        const errors = {};
        if (!f.name.trim()) errors.name = 'Bitte einen Namen eingeben.';
        if (f.no.trim() && items.some((i) => i.no.toLocaleLowerCase('de-DE') === f.no.trim().toLocaleLowerCase('de-DE')))
          errors.no = `Nummer ${f.no.trim()} gibt es schon.`;
        const sizes = sizesOf(f.cat).length ? sizesOf(f.cat) : [{ name: '' }];
        const filled = sizes.filter((z) => (f.prices[z.name] ?? '').trim());
        if (!filled.length) errors.price = 'Artikel konnte nicht angelegt werden, weil der Preis fehlt.';
        for (const z of filled)
          if (O.cents(f.prices[z.name]) === null) errors[`np:${z.name}`] = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';
        f.errors = errors;
        if (Object.keys(errors).length) {
          const first = Object.keys(errors)[0];
          return first === 'name' ? 'new-name' : first === 'no' ? 'new-no' : first.startsWith('np:') ? `np-${first.slice(3) || 'std'}` : `np-${sizes[0].name || 'std'}`;
        }
        const id = `n${Date.now()}`;
        items.push({
          id,
          no: f.no.trim() || '–',
          name: f.name.trim(),
          cat: f.cat,
          variants: filled.map((z) => ({ name: z.name, price: O.cents(f.prices[z.name]) })),
          options: [],
          base: [],
          ingredients: [],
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

  // Aufgeklappt bleibt aufgeklappt, auch wenn das Blatt neu gezeichnet wird.
  document.addEventListener(
    'toggle',
    (e) => {
      const key = e.target.dataset?.open;
      if (key && ui.sheet) ui.sheet[key] = e.target.open;
    },
    true,
  );
  // Vor der Blatt-Regel: Escape bricht nur die offene Zutat ab, nicht das ganze Blatt. Enter speichert sie.
  document.addEventListener(
    'keydown',
    (e) => {
      if (!ui.sheet?.ing) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        document.querySelector('[data-act="ingcancel"], [data-act="ingdelno"]')?.click();
      } else if (e.key === 'Enter' && e.target.matches?.('.ingform input')) {
        e.preventDefault();
        document.querySelector('[data-act="ingsave"]')?.click();
      }
    },
    true,
  );
  // Escape bricht nur das offene Formular der Pflicht-Auswahl ab, Enter speichert es.
  document.addEventListener(
    'keydown',
    (e) => {
      if (!ui.sheet?.ch) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        document.querySelector('[data-act="chcancel"]')?.click();
      } else if (e.key === 'Enter' && e.target.matches?.('.ingform input')) {
        e.preventDefault();
        document.querySelector('[data-act="chsave"]')?.click();
      }
    },
    true,
  );
  // Ziehen ist nur eine Abkürzung für die Pfeile: Abgelegt wird an den Platz der Zeile darunter.
  let dragged = null;
  document.addEventListener('dragstart', (e) => {
    const row = e.target.closest?.('.catrow');
    if (!row) return;
    dragged = row.dataset.cat;
    e.dataTransfer.effectAllowed = 'move';
    row.classList.add('is-dragging');
  });
  document.addEventListener('dragover', (e) => {
    if (dragged && e.target.closest?.('.catrow')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    const row = e.target.closest?.('.catrow');
    if (!dragged || !row) return;
    e.preventDefault();
    const to = cats.findIndex((c) => c.id === row.dataset.cat);
    if (row.dataset.cat !== dragged) moveCat(dragged, to);
    dragged = null;
    app.paint();
  });
  document.addEventListener('dragend', () => {
    dragged = null;
    document.querySelector('.catrow.is-dragging')?.classList.remove('is-dragging');
  });
  // Escape und Enter gelten im offenen Formular einer Kategorie zuerst dort.
  document.addEventListener(
    'keydown',
    (e) => {
      if (ui.sheet?.kind !== 'cats') return;
      if (e.key === 'Enter' && e.target.id === 'cat-new') {
        e.preventDefault();
        document.querySelector('[data-act="catnew"]')?.click();
      } else if (e.key === 'Enter' && e.target.id === 'cat-ren') {
        e.preventDefault();
        document.querySelector('[data-act="catrensave"]')?.click();
      } else if (e.key === 'Escape' && (ui.sheet.rename || ui.sheet.ask)) {
        e.stopPropagation();
        document.querySelector('[data-act="catrencancel"], [data-act="catdelno"]')?.click();
      }
    },
    true,
  );
  // Der Betrag steht vorbelegt auf 0,00: beim Hineingehen markiert, damit Tippen ihn ersetzt.
  document.addEventListener('focusin', (e) => {
    if (e.target.id === 'ing-credit') e.target.select();
  });

  if (s === 'umhaengen' || s === 'einheit-groesse' || s === 'preis-eintragen') {
    const key = { umhaengen: 'moveyes', 'einheit-groesse': 'psize-groß', 'preis-eintragen': 'ap-klein' }[s];
    const target = document.querySelector(`[data-focus-key="${key}"]`);
    target?.focus();
    target?.scrollIntoView({ block: 'center' });
  }
  if (s === 'zutat-gespeichert') {
    app.toast(`${demoChamp.name} gespeichert. Gilt ab sofort für neue Bestellungen.`);
    app.paint();
  }
  if (wahlPreset) {
    const key = { 'wahl-neu': 'ch-name', 'wahl-option': 'ch-name', 'wahl-uebernehmen': 'chfrom-i9', 'wahl-doppelt': 'chsave' }[s];
    const target = key ? document.querySelector(`[data-focus-key="${key}"]`) : document.querySelector('#ch-more > summary');
    if (key) target.focus();
    target.scrollIntoView({ block: key ? 'center' : 'start' });
  }
  // Fokus wie im echten Ablauf; das Blatt rollt zum Bereich, sonst läge der Zustand am Handy außer Sicht.
  if (ingPreset) {
    const key = { 'zutat-neu': 'ing-name', 'zutat-aendern': 'ing-name', 'zutat-doppelt': 'ing-name', 'zutat-betrag': 'ing-credit', 'zutat-speichert': 'ing-busy', 'zutat-gespeichert': `ing-edit-${demoChamp.id}` }[s];
    const target = key ? document.querySelector(`[data-focus-key="${key}"]`) : document.querySelector('#ing-more > summary');
    if (key) target.focus();
    target.scrollIntoView({ block: key ? 'center' : 'start' });
  }
})();
