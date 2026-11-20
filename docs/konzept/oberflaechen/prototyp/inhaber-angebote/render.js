// Prototyp K10 · Inhaber · Angebote (ADR 0065 Punkt 2, AP-178). Tagespreis: ein fester Preis je Gericht an bestimmten
// Wochentagen und für bestimmte Bestellarten. Die Auswahl ist eine Regel — ganze Kategorie in einer Größe mit Ausnahmen,
// oder einzelne Gerichte mit jeder oder bestimmten Größen. Die Art der Auswahl, Kategorie und Größe stehen nach dem
// Anlegen fest; Name, Preis, Tage, Bestellarten, Ausnahmen und Gerichte bleiben änderbar. Entfernen heißt archivieren.
// Der Server rechnet den Preis; ein Angebot wirkt nur, wo es unter dem Kartenpreis liegt. Feiertage trägt der Inhaber
// unter der Liste selbst ein (ADR 0065, Variante B); ein Angebot mit „Feiertag“ gilt dann zusätzlich an ihnen. Die Kombis
// stehen in einem eigenen Abschnitt unter den Tagespreisen; ihre Teile liegen in kombi.js.
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;
  const M = window.fluvoMenu;
  const F = window.fluvoOffers;
  const { esc } = window.h;

  window.fluvoStates = [
    ['normal', 'Gefüllt'],
    ['leer', 'Leer'],
    ['offline', 'Offline'],
    ['fehler', 'Fehler beim Laden'],
    ['unvollstaendig', 'Unvollständig'],
    ['gespeichert', 'Gespeichert'],
    ['neu', 'Neues Angebot'],
    ['neu-kategorie', 'Neu: ganze Kategorie'],
    ['neu-gerichte', 'Neu: einzelne Gerichte'],
    ['bearbeiten', 'Bearbeiten'],
    ['nicht-guenstiger', 'Nicht günstiger'],
    ['fehlt', 'Angaben fehlen'],
    ['entfernen', 'Entfernen'],
    ['nur-feiertag', 'Nur an Feiertagen'],
    ['feiertage-leer', 'Feiertage: leer'],
    ['feiertag-eintragen', 'Feiertag eintragen'],
    ['feiertag-abgelehnt', 'Feiertag: gibt es schon'],
    ['feiertag-entfernen', 'Feiertag entfernen'],
    ['feiertag-senden', 'Feiertag wird eingetragen'],
    ['kombi-laden', 'Kombis: laden'],
    ['kombi-fehler', 'Kombis: Fehler beim Laden'],
    ['kombi-leer', 'Kombis: leer'],
    ['kombi-warnungen', 'Kombis: Warnungen'],
    ['kombi-gespeichert', 'Kombis: gespeichert'],
    ['kombi-neu', 'Kombi: neu'],
    ['kombi-bestandteil', 'Kombi: Bestandteil offen'],
    ['kombi-hinweise', 'Kombi: Hinweise'],
    ['kombi-fehlt', 'Kombi: Angaben fehlen'],
    ['kombi-abgelehnt', 'Kombi: vom Server abgelehnt'],
    ['kombi-senden', 'Kombi: wird gespeichert'],
    ['kombi-unklar', 'Kombi: unklarer Ausgang'],
    ['kombi-unklar-aendern', 'Kombi: unklar beim Ändern'],
    ['kombi-bearbeiten', 'Kombi: bearbeiten'],
    ['kombi-offline', 'Kombi: offline'],
    ['kombi-entfernen', 'Kombi: entfernen'],
  ];
  const s = O.preset ?? 'normal';

  // Eigene Kopie, damit Vorführ-Zustände immer gleich aussehen.
  const offers = s === 'leer' ? [] : F.offers.map((o) => structuredClone(o));
  // Größe „Familie“ wurde in der Speisekarte entfernt; das Angebot zeigt noch darauf.
  if (s === 'unvollstaendig')
    offers.push({ id: 'of5', name: 'Großer Sonntag', price: 1400, days: ['so'], types: ['delivery', 'pickup', 'takeaway'], active: true, pick: { kind: 'category', cat: 'pizza', size: 'Familie', except: [] } });

  // Kommende Feiertage; bei „Nur an Feiertagen“ ist keiner mehr eingetragen, damit der Hinweis am Angebot zu sehen ist.
  const holidays = s === 'feiertage-leer' || s === 'nur-feiertag' ? [] : F.holidays.map((h) => ({ ...h }));
  if (s === 'nur-feiertag')
    offers.push({ id: 'of7', name: 'Feiertagspizza', price: 650, days: [], holidays: true, types: ['delivery', 'pickup', 'takeaway'], active: true, pick: { kind: 'category', cat: 'pizza', size: 'klein', except: [] } });

  const ui = {
    sheet: null,
    online: s !== 'offline',
    error: s === 'fehler',
    saved: s === 'gespeichert' ? 'Pizzatag' : null,
  };
  const why = () => (!ui.online ? O.OFFLINE_WHY : ui.error ? LOAD_WHY : null);
  const LOAD_WHY = 'Die Angebote sind nicht geladen. Erst erneut laden, dann ändern.';
  const LOCKED = 'Kategorie und Größe lassen sich nach dem Anlegen nicht ändern.';

  const ALL_DAYS = F.DAYS.map(([k]) => k);
  const firstDay = (o) => (o.days.length ? Math.min(...o.days.map((d) => ALL_DAYS.indexOf(d))) : ALL_DAYS.length);
  // Unvollständige zuerst (nur dort ist etwas zu tun), dann nach Wochentag. Nicht nach an/aus, damit eine Karte beim
  // Umschalten nicht springt.
  const sorted = () =>
    [...offers].sort((a, b) => Number(Boolean(F.incomplete(b.pick))) - Number(Boolean(F.incomplete(a.pick))) || firstDay(a) - firstDay(b) || a.name.localeCompare(b.name, 'de-DE'));

  // ---------- Blatt öffnen ----------
  const openOffer = (id, back, extra = {}) => {
    const o = id ? offers.find((x) => x.id === id) : null;
    const p = o?.pick;
    ui.sheet = {
      kind: 'offer',
      id,
      back,
      title: o?.name ?? 'Neues Angebot',
      name: o?.name ?? '',
      price: O.euroInput(o?.price),
      days: o ? [...o.days] : [],
      holidays: o?.holidays ?? false,
      types: o ? [...o.types] : ['delivery', 'pickup', 'takeaway'],
      active: o?.active ?? true,
      mode: p?.kind ?? null,
      cat: p?.kind === 'category' ? p.cat : null,
      size: p?.kind === 'category' ? p.size : null,
      except: p?.kind === 'category' ? [...p.except] : [],
      items: p?.kind === 'items' ? p.items.map((x) => ({ id: x.id, sizes: x.sizes ? [...x.sizes] : null })) : [],
      // Beim Anlegen bleibt die Auswahl je Kategorie erhalten, wenn man umschaltet; nichts geht still verloren.
      sizeBy: {},
      exceptBy: {},
      q: '',
      errors: {},
      remove: false,
      ...extra,
    };
  };
  if (s === 'neu') openOffer(null, 'newoffer');
  if (s === 'neu-kategorie') openOffer(null, 'newoffer', { name: 'Pizzatag', price: '6,00', days: ['mo'], mode: 'category', cat: 'pizza', size: 'klein', except: ['o26'], q: '28' });
  if (s === 'neu-gerichte')
    openOffer(null, 'newoffer', { name: 'Nudeltag', price: '8,50', days: ['di'], mode: 'items', items: [{ id: 'i7', sizes: null }, { id: 'i8', sizes: null }, { id: 'i23', sizes: ['klein'] }], q: 'pizza' });
  if (s === 'bearbeiten') openOffer('of1', 'edit-of1');
  if (s === 'nicht-guenstiger') openOffer('of2', 'edit-of2');
  if (s === 'fehlt') openOffer(null, 'newoffer', { name: '', price: 'sechs', types: [], mode: 'items' });
  if (s === 'entfernen') openOffer('of1', 'edit-of1', { remove: true });

  // Auswahl im Blatt in der Form der Stammdaten, für Kurzform und Warnung.
  const formPick = (f) =>
    f.mode === 'category' ? { kind: 'category', cat: f.cat, size: f.size, except: f.except } : { kind: 'items', items: f.items };

  // ---------- Bausteine dieser Seite ----------
  const chip = ({ label, sr, act, data = {}, key, on, why: w }) => {
    const attrs = Object.entries(data)
      .map(([k, v]) => `data-${k}="${esc(v)}"`)
      .join(' ');
    const text = sr ? `<span aria-hidden="true">${esc(label)}</span><span class="visually-hidden">${esc(sr)}</span>` : esc(label);
    return `<button type="button" class="btn" data-act="${act}" ${attrs} data-focus-key="${esc(key)}" aria-pressed="${Boolean(on)}"${w ? ` aria-disabled="true" data-why="${esc(w)}"` : ''}>${on ? I('check') : ''}${text}${w ? `<span class="visually-hidden">. Gesperrt. ${esc(w)}</span>` : ''}</button>`;
  };
  // Einfachwahl nach dem Muster der Pflicht-Auswahl (bausteine.css): role="radio" mit aria-checked. Nur die gewählte
  // (sonst die erste) Option liegt in der Tab-Reihenfolge; die Pfeiltasten wählen die nächste.
  const radio = ({ label, act, data = {}, key, on, tab }) => {
    const attrs = Object.entries(data)
      .map(([k, v]) => `data-${k}="${esc(v)}"`)
      .join(' ');
    return `<button type="button" class="btn" role="radio" data-act="${act}" ${attrs} data-focus-key="${esc(key)}" aria-checked="${Boolean(on)}" tabindex="${tab ? 0 : -1}">${on ? I('check') : ''}${esc(label)}</button>`;
  };
  const radios = (opts) => {
    const anyOn = opts.some((o) => o.on);
    return opts.map((o, n) => radio({ ...o, tab: anyOn ? o.on : n === 0 })).join('');
  };
  const choice = ({ act, data, key, icon, title, sub, on, tab }) => `
    <button type="button" class="choice" role="radio" data-act="${act}" data-mode="${esc(data)}" data-focus-key="${key}" aria-checked="${on}" tabindex="${tab ? 0 : -1}">
      <span class="choice__ic">${I(on ? 'check' : icon)}</span>
      <span class="choice__text"><b>${esc(title)}</b><span>${esc(sub)}</span></span>
    </button>`;
  const errorText = (f, k) => (f.errors[k] ? `<p class="field__error" id="err-${k}">${esc(f.errors[k])}</p>` : '');
  // Der Fehler gehört in den Namen der Gruppe: aria-describedby an einer Gruppe liest ein Vorleser beim Fokus auf eine
  // Option meist nicht vor.
  const labelled = (f, head, k) => ` aria-labelledby="${head}${f.errors[k] ? ` err-${k}` : ''}"`;
  const pricesOf = (i) => i.variants.map((v) => `${v.name ? `${v.name} ` : ''}${M.euro(v.price)}`).join(' · ');
  const itemLabel = (i) => `Nr. ${i.no} · ${i.name}`;

  // Prototyp-Uhr wie shared/data.js: Fr 16.10. Im Produkt sagt der Server je Angebot, ob es am Geschäftstag gilt.
  const TODAY_KEY = 'fr';
  const notToday = (o) => o.active && !o.days.includes(TODAY_KEY);
  const onWord = (o) => (o.active ? `an${notToday(o) ? ' · gilt heute nicht' : ''}` : 'aus');
  const stateWord = (o) => {
    if (F.incomplete(o.pick)) return `<span class="ocard__state ocard__state--warn">${I('alert')}unvollständig · ${onWord(o)}</span>`;
    return o.active ? `<span class="ocard__state">${I('check')}${onWord(o)}</span>` : `<span class="ocard__state">${I('minus')}aus</span>`;
  };

  // ---------- Hinweise der Seite ----------
  const notes = () => {
    const n = [];
    if (!ui.online) n.push(O.offlineNote());
    if (ui.error)
      n.push(
        `<div class="note note--error" role="alert">${I('error')}<div><b>Angebote nicht geladen</b><span>Der Server hat nicht geantwortet. Die Annahme rechnet trotzdem mit den gespeicherten Angeboten.</span></div><div class="note__acts">${O.btn({ label: 'Erneut laden', act: 'reload' })}</div></div>`,
      );
    // Bleibt nach dem Speichern stehen, bis etwas anderes geschieht; die Ansage macht die Meldung unten.
    if (ui.saved)
      n.push(
        `<div class="note note--info">${I('check')}<div><b>${esc(ui.saved)} gespeichert</b><span>Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.</span></div></div>`,
      );
    return n.length ? `<div class="notes">${n.join('')}</div>` : '';
  };

  // ---------- Liste ----------
  // Kein Defekt: Das Angebot ist in Ordnung, es fehlt nur ein Eintrag. Deshalb als Info, nicht als Warnung.
  const waitsForHoliday = (o) => o.holidays && !o.days.length && !holidays.length;
  const holidayHint = `<div class="note note--info">${I('info')}<div><b>Kein kommender Feiertag eingetragen</b><span>Das Angebot gilt nur an Feiertagen. Unten einen Feiertag eintragen oder Tage wählen.</span></div></div>`;
  const gapNote = (gap) =>
    `<div class="note note--warning">${I('alert')}<div><b>Unvollständig: ${esc(gap.title)}</b><span>Das Angebot wirkt deshalb für kein Gericht. ${esc(gap.fix)}</span></div></div>`;
  const card = (o) => {
    const gap = F.incomplete(o.pick);
    const weak = gap ? [] : F.notCheaper(o.pick, o.price);
    return `<li class="ocard">
      <div class="ocard__head">
        <h3 class="ocard__name">${esc(o.name)}</h3>
        ${stateWord(o)}
      </div>
      <p class="ocard__price">${M.euro(o.price)}<span> je Gericht</span></p>
      <dl class="ocard__vals">
        <div><dt>Tage</dt><dd>${esc(F.daysText(o.days, o.holidays))}${notToday(o) ? ' · Gilt heute nicht' : ''}</dd></div>
        <div><dt>Bestellarten</dt><dd>${esc(F.typesText(o.types))}</dd></div>
        <div class="ocard__wide"><dt>Gerichte</dt><dd>${esc(F.pickText(o.pick))}</dd></div>
      </dl>
      ${gap ? gapNote(gap) : ''}
      ${waitsForHoliday(o) ? holidayHint : ''}
      ${weak.length ? `<div class="note note--warning">${I('alert')}<div><b>Wirkt für Nr. ${esc(weak.join(', '))} nicht</b><span>Dort ist die Karte nicht teurer als ${M.euro(o.price)}.</span></div></div>` : ''}
      <div class="ocard__acts">
        ${O.btn({ label: o.active ? 'Ausschalten' : 'Einschalten', act: 'toggle', data: { id: o.id }, key: `toggle-${o.id}`, why: why(), srLabel: o.name })}
        ${O.btn({ label: 'Bearbeiten', act: 'edit', data: { id: o.id }, key: `edit-${o.id}`, popup: true, srLabel: o.name })}
      </div>
    </li>`;
  };

  const listPanel = () => {
    const head = (title) => `
      <div class="panel__head">
        <h2 id="h-offers">${title}</h2>
        ${O.btn({ label: 'Neues Angebot', act: 'newoffer', kind: 'primary', icon: 'plus', why: why(), popup: true })}
      </div>`;
    if (ui.error)
      return `<section class="panel" aria-labelledby="h-offers">${head('Tagespreise')}<p class="panel__hint">Noch nichts geladen. Oben „Erneut laden“ tippen.</p></section>`;
    if (!offers.length)
      return `<section class="panel" aria-labelledby="h-offers">
        ${head('Noch keine Tagespreise')}
        <p>Ein Angebot setzt an bestimmten Tagen einen festen Preis je Gericht, zum Beispiel montags jede kleine Pizza für 6,00 €.</p>
        <p class="panel__hint">Annahme und KI rechnen ihn automatisch, wenn Tag und Bestellart passen. Es zählt der Tag, an dem das Essen rausgeht.</p>
      </section>`;
    const on = offers.filter((o) => o.active).length;
    return `<section class="panel" aria-labelledby="h-offers">
      ${head(`Tagespreise · ${offers.length}`)}
      <p class="panel__hint">${on} von ${offers.length} an. Annahme und KI rechnen den Preis automatisch, wenn Tag und Bestellart passen; es zählt der Tag, an dem das Essen rausgeht.</p>
      <ul class="ocards">${sorted().map(card).join('')}</ul>
    </section>`;
  };

  // ---------- Blatt: Teile ----------
  const daysGroup = (f) => {
    const all = f.days.length === 7;
    return `<div class="sheet__group">
      <h3 id="o-days">Gilt an</h3>
      <div class="chips" role="group"${labelled(f, 'o-days', 'days')}>
        ${chip({ label: 'Jeden Tag', sr: 'Jeden Tag, schaltet alle sieben Tage', act: 'alldays', key: 'day-all', on: all })}
        ${F.DAYS.map(([k, short, long]) => chip({ label: short, sr: long, act: 'day', data: { day: k }, key: `day-${k}`, on: f.days.includes(k) })).join('')}
        ${chip({ label: 'Feiertag', sr: 'Feiertage, die unten auf der Seite eingetragen sind', act: 'holidays', key: 'day-holidays', on: f.holidays })}
      </div>
      <p class="panel__hint">Feiertag: zusätzlich an den eingetragenen Feiertagen. Ein Feiertag schaltet keinen Wochentag ab.</p>
      ${errorText(f, 'days')}
    </div>`;
  };
  const typesGroup = (f) => `<div class="sheet__group">
      <h3 id="o-types">Bestellarten</h3>
      <div class="chips" role="group"${labelled(f, 'o-types', 'types')}>
        ${F.TYPES.map(([k, label]) => chip({ label, act: 'type', data: { type: k }, key: `type-${k}`, on: f.types.includes(k) })).join('')}
      </div>
      ${errorText(f, 'types')}
    </div>`;

  // Kombis: eigener Abschnitt und eigenes Blatt; teilen Tage, Bestellarten und die Bausteine dieser Seite.
  const K = window.fluvoComboPage({ s, ui, why, I, O, M, F, esc, chip, radios, errorText, labelled, pricesOf, itemLabel, daysGroup, typesGroup, TODAY_KEY, app: () => app });

  const searchBox = (f, label, hint) => `<div class="search">
      <label class="field__label" for="o-q">${esc(label)}</label>
      <div class="search__box">${I('search')}<input class="search__input" id="o-q" type="search" data-bind="q" data-focus-key="o-q" placeholder="Nummer oder Name" value="${esc(f.q)}" autocomplete="off" aria-describedby="o-q-hint${f.errors.items ? ' err-items' : ''}" /></div>
      <p class="field__hint" id="o-q-hint">${esc(hint)}</p>
    </div>`;
  const results = (f, list, row) => {
    if (!f.q.trim()) return '';
    const hits = F.search(f.q, list);
    if (!hits.length) return '<p class="panel__hint">Nichts gefunden.</p>';
    return `<ul class="setrows opicks" aria-label="Treffer">${hits.map(row).join('')}</ul>`;
  };

  // Ganze Kategorie: beim Anlegen Kategorie und Größe wählen; Ausnahmen bleiben änderbar.
  const categoryPart = (f) => {
    const c = F.catById(f.cat);
    const sizes = c ? F.sizesOf(c.id) : [];
    const fixed = Boolean(f.id);
    const choose = fixed
      ? `<dl class="ocard__vals ocard__vals--sheet">
          <div><dt>Kategorie</dt><dd>${esc(c?.name ?? 'entfernt')}</dd></div>
          <div><dt>Größe</dt><dd>${esc(f.size ?? 'keine')}</dd></div>
        </dl>
        <p class="panel__hint">${LOCKED}</p>`
      : `<div class="sheet__group">
          <h3 id="o-cat">Kategorie</h3>
          <div class="chips" role="radiogroup"${labelled(f, 'o-cat', 'cat')}>${radios(
            F.categories.map((x) => ({ label: x.name, act: 'cat', data: { cat: x.id }, key: `cat-${x.id}`, on: f.cat === x.id })),
          )}</div>
          ${errorText(f, 'cat')}
        </div>
        ${
          c
            ? sizes.length
              ? `<div class="sheet__group">
                  <h3 id="o-size">Größe</h3>
                  <div class="chips" role="radiogroup"${labelled(f, 'o-size', 'size')}>${radios(
                    sizes.map((z) => ({ label: z, act: 'size', data: { size: z }, key: `size-${z}`, on: f.size === z })),
                  )}</div>
                  ${errorText(f, 'size')}
                  <p class="panel__hint">Eine Größe je Angebot. Für eine zweite Größe ein zweites Angebot anlegen.</p>
                </div>`
              : `<p class="panel__hint">${esc(c.name)} hat keine Größen: Das Angebot gilt für jedes Gericht der Kategorie.</p>`
            : ''
        }
        <p class="panel__hint">${LOCKED}</p>`;
    if (!c && !fixed) return choose;
    const inCat = F.items.filter((i) => i.cat === f.cat);
    const ex = f.except.map(F.itemById).filter(Boolean).sort(F.byNo);
    const exRow = (i) => `<li class="setrow">
        <div class="setrow__main"><b>${esc(itemLabel(i))}</b><span>gehört nicht dazu</span></div>
        <div class="setrow__acts">${O.btn({ label: 'Wieder aufnehmen', act: 'unexcept', data: { id: i.id }, key: `unex-${i.id}`, srLabel: itemLabel(i) })}</div>
      </li>`;
    const hitRow = (i) => {
      const out = f.except.includes(i.id);
      return `<li class="setrow">
        <div class="setrow__main"><b>${esc(itemLabel(i))}</b><span>${out ? 'ausgenommen' : `im Angebot · Karte ${esc(pricesOf(i))}`}</span></div>
        <div class="setrow__acts">${out ? O.btn({ label: 'Wieder aufnehmen', act: 'unexcept', data: { id: i.id }, key: `hit-${i.id}`, srLabel: itemLabel(i) }) : O.btn({ label: 'Ausnehmen', act: 'except', data: { id: i.id }, key: `hit-${i.id}`, srLabel: itemLabel(i) })}</div>
      </li>`;
    };
    return `${choose}
      <div class="note note--info">${I('info')}<div><b>Neue Gerichte sind automatisch dabei</b><span>Gerichte, die später in dieser Kategorie angelegt werden, sind automatisch im Angebot.</span></div></div>
      <div class="sheet__group">
        <h3 id="o-ex">Ausnahmen · ${ex.length}</h3>
        <p class="panel__hint">Gerichte der Kategorie, die nicht dazugehören.</p>
        ${ex.length ? `<ul class="setrows opicks" aria-labelledby="o-ex">${ex.map(exRow).join('')}</ul>` : '<p class="panel__hint">Keine: Jedes Gericht der Kategorie gehört dazu.</p>'}
        ${searchBox(f, 'Gericht ausnehmen', `Sucht nur in ${c?.name ?? 'der Kategorie'}, zum Beispiel 24 oder Tonno.`)}
        ${results(f, inCat, hitRow)}
      </div>`;
  };

  // Einzelne Gerichte: Suche über die ganze Karte; die gewählten stehen immer oben.
  const itemsPart = (f) => {
    const chosen = f.items.map((x) => ({ ...x, item: F.itemById(x.id) })).filter((x) => x.item);
    const chosenRow = ({ id, sizes, item }) => {
      const own = F.itemSizes(item);
      const err = f.errors[`isize-${id}`];
      return `<li class="setrow opick">
        <div class="setrow__main"><b>${esc(itemLabel(item))}</b><span>Karte ${esc(pricesOf(item))}</span></div>
        <div class="setrow__acts">${O.btn({ label: 'Entfernen', act: 'unpick', data: { id }, key: `unpick-${id}`, srLabel: itemLabel(item) })}</div>
        ${
          own.length
            ? `<div class="opick__sizes">
                <span class="visually-hidden" id="isl-${id}">Größen für Nr. ${esc(item.no)}</span>
                <div class="chips" role="group" aria-labelledby="isl-${id}${err ? ` err-isize-${id}` : ''}">
                  ${chip({ label: 'Jede Größe', act: 'isize', data: { id, size: '' }, key: `isize-${id}-any`, on: sizes === null })}
                  ${own.map((z) => chip({ label: z, act: 'isize', data: { id, size: z }, key: `isize-${id}-${z}`, on: Boolean(sizes?.includes(z)) })).join('')}
                </div>
                ${err ? `<p class="field__error" id="err-isize-${id}">${esc(err)}</p>` : ''}
              </div>`
            : ''
        }
      </li>`;
    };
    const hitRow = (i) => {
      const on = f.items.some((x) => x.id === i.id);
      return `<li class="setrow">
        <div class="setrow__main"><b>${esc(itemLabel(i))}</b><span>${on ? 'schon gewählt' : `${esc(F.catById(i.cat)?.name ?? '')} · Karte ${esc(pricesOf(i))}`}</span></div>
        <div class="setrow__acts">${on ? O.btn({ label: 'Entfernen', act: 'unpick', data: { id: i.id }, key: `hit-${i.id}`, srLabel: itemLabel(i) }) : O.btn({ label: 'Hinzufügen', act: 'addpick', data: { id: i.id }, key: `hit-${i.id}`, icon: 'plus', srLabel: itemLabel(i) })}</div>
      </li>`;
    };
    return `<div class="sheet__group">
        <h3 id="o-items">Gewählte Gerichte · ${chosen.length}</h3>
        ${chosen.length ? `<ul class="setrows opicks" aria-labelledby="o-items">${chosen.map(chosenRow).join('')}</ul>` : '<p class="panel__hint">Noch keins gewählt.</p>'}
        ${errorText(f, 'items')}
      </div>
      <div class="sheet__group">
        ${searchBox(f, 'Gericht hinzufügen', 'Sucht in der ganzen Karte, zum Beispiel 7 oder Spaghetti.')}
        ${results(f, F.items, hitRow)}
      </div>`;
  };

  const pickGroup = (f) => {
    if (f.id)
      return `<div class="sheet__group">
        <h3>Was gehört dazu</h3>
        <p><b>${f.mode === 'category' ? 'Ganze Kategorie' : 'Einzelne Gerichte'}</b> · beim Anlegen gewählt, bleibt so</p>
      </div>
      ${f.mode === 'category' ? categoryPart(f) : itemsPart(f)}`;
    return `<div class="sheet__group">
        <h3 id="o-mode">Was gehört dazu</h3>
        <div class="choices choices--2" role="radiogroup"${labelled(f, 'o-mode', 'mode')}>
          ${choice({ act: 'mode', data: 'category', key: 'mode-category', icon: 'list', title: 'Ganze Kategorie', sub: 'eine Größe, mit Ausnahmen', on: f.mode === 'category', tab: f.mode !== 'items' })}
          ${choice({ act: 'mode', data: 'items', key: 'mode-items', icon: 'book', title: 'Einzelne Gerichte', sub: 'aus der ganzen Karte', on: f.mode === 'items', tab: f.mode === 'items' })}
        </div>
        ${errorText(f, 'mode')}
        <p class="panel__hint">Nur beim Anlegen wählbar, danach fest.</p>
      </div>
      ${f.mode === 'category' ? categoryPart(f) : f.mode === 'items' ? itemsPart(f) : ''}`;
  };

  // Warnt, sperrt aber nicht: Wo die Karte nicht teurer ist, rechnet der Server den Kartenpreis.
  const weakOf = (f) => (f.mode ? F.notCheaper(formPick(f), O.cents(f.price)) : []);
  const weakNote = (f) => {
    const weak = weakOf(f);
    return weak.length
      ? `<div class="note note--warning">${I('alert')}<div><b>Wirkt für Nr. ${esc(weak.join(', '))} nicht</b><span>Dort ist die Karte nicht teurer als ${M.euro(O.cents(f.price))}. Speichern geht trotzdem.</span></div></div>`
      : '';
  };

  const stateGroup = (f) => {
    if (!f.id)
      return `<div class="sheet__group">
        <h3 id="o-active">Nach dem Anlegen</h3>
        <div class="chips" role="radiogroup" aria-labelledby="o-active">${radios([
          { label: 'Gleich an', act: 'active', data: { on: 'yes' }, key: 'active-yes', on: f.active },
          { label: 'Erst einmal aus', act: 'active', data: { on: 'no' }, key: 'active-no', on: !f.active },
        ])}</div>
      </div>`;
    const o = offers.find((x) => x.id === f.id);
    return `<div class="sheet__group">
      <h3>Zustand</h3>
      <div class="ostate">
        <p>Das Angebot ist <b>${o.active ? 'an' : 'aus'}</b>.</p>
        ${O.btn({ label: o.active ? 'Ausschalten' : 'Einschalten', act: 'sheettoggle', why: why() })}
      </div>
      <p class="panel__hint">Wirkt sofort, ohne Speichern.</p>
    </div>`;
  };

  const removeSheet = (f) => {
    const o = offers.find((x) => x.id === f.id);
    return O.sheet({
      title: `${o.name} entfernen?`,
      line: false,
      body: `<ul class="consequences">
          <li>Ab der nächsten Bestellung gilt wieder der Kartenpreis.</li>
          <li>Angenommene Bestellungen behalten ihren Preis und den Namen des Angebots.</li>
          <li>Zurückholen geht nicht; nur neu anlegen.</li>
        </ul>
        ${o.active ? '<p class="panel__hint">Nur für eine Weile? Dann lieber ausschalten.</p>' : ''}`,
      actions: `${!ui.online ? `<p class="blocked">${esc(O.OFFLINE_WHY)}</p>` : ''}${O.btn({ label: 'Angebot entfernen', act: 'removeyes', kind: 'primary', big: true, why: why() })}${o.active ? O.btn({ label: 'Stattdessen ausschalten', act: 'removeoff', why: why() }) : ''}`,
    });
  };

  const offerSheet = () => {
    const f = ui.sheet;
    if (f.remove) return removeSheet(f);
    return O.sheet({
      title: f.title,
      sub: 'Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.',
      body: `
        ${f.id && F.incomplete(offers.find((x) => x.id === f.id).pick) ? gapNote(F.incomplete(offers.find((x) => x.id === f.id).pick)) : ''}
        ${O.field({ id: 'o-name', bind: 'name', label: 'Name', value: f.name, error: f.errors.name, maxlength: 40, hint: 'Höchstens 40 Zeichen. Der Name steht auf jedem Bon — keine Kundennamen.' })}
        ${O.field({ id: 'o-price', bind: 'price', label: 'Preis je Gericht in €', value: f.price, inputmode: 'decimal', error: f.errors.price, hint: 'Ersetzt den Kartenpreis. Extras kommen obendrauf.' })}
        ${weakNote(f)}
        ${daysGroup(f)}
        ${typesGroup(f)}
        ${pickGroup(f)}
        ${stateGroup(f)}
        ${f.id ? `<div class="sheet__group">${O.btn({ label: 'Angebot entfernen', act: 'removeask', icon: 'trash', why: why(), popup: true })}</div>` : ''}`,
      actions: `${why() ? `<p class="blocked">${esc(why())}</p>` : ''}${O.btn({ label: f.id ? 'Speichern' : 'Anlegen', act: 'save', kind: 'primary', big: true, why: why() })}`,
    });
  };

  // ---------- Feiertage ----------
  // Eine einfache Liste wie „Urlaub und einzelne Tage“ auf der Seite der Öffnungszeiten: Datum mit Wochentag,
  // Bezeichnung, Entfernen mit kurzer Rückfrage. Ob ein Datum vergangen ist, entscheidet im Produkt der Server.
  // Eintragen steht als Zeile unter der Liste (Datum, freiwillige Bezeichnung), Entfernen fragt in der Zeile nach.
  const hf = { date: '', label: '', error: null, confirm: null, busy: s === 'feiertag-senden' };
  if (s === 'feiertag-senden') Object.assign(hf, { date: '2027-04-05', label: 'Ostermontag' });
  if (s === 'feiertag-eintragen') Object.assign(hf, { date: '2027-04-05', label: 'Ostermontag' });
  if (s === 'feiertag-abgelehnt') Object.assign(hf, { date: '2026-12-25', error: 'Dieser Tag ist schon als Feiertag eingetragen.' });
  if (s === 'feiertag-entfernen') hf.confirm = 'h3';
  const holidayRow = (h) => {
    const d = F.dateText(h.date);
    const sd = F.dateSpoken(h.date);
    const acts =
      hf.confirm === h.id
        ? `<span>Feiertag ${esc(d)} entfernen?</span>${O.btn({ label: 'Ja, entfernen', act: 'holidayremove', data: { id: h.id }, key: `hyes-${h.id}`, kind: 'attention', why: why(), srLabel: sd })}${O.btn({ label: 'Abbrechen', act: 'holidaycancel', data: { id: h.id }, key: `hno-${h.id}`, srLabel: sd })}`
        : O.btn({ label: 'Entfernen', act: 'holidayask', data: { id: h.id }, key: `hremove-${h.id}`, why: why() ?? (hf.busy ? SENDING_WHY : null), srLabel: sd });
    return `<li class="setrow setrow--icon">
      <span class="setrow__ic">${I('calendar')}</span>
      <div class="setrow__main"><b>${esc(d)}</b><span>${esc(h.label ?? 'ohne Bezeichnung')}</span></div>
      <div class="setrow__acts">${acts}</div>
    </li>`;
  };
  const holidayPanel = () => `<section class="panel" aria-labelledby="h-holidays">
      <div class="panel__head"><h2 id="h-holidays">Feiertage${holidays.length ? ` · ${holidays.length}` : ''}</h2></div>
      <p class="panel__hint">An diesen Tagen gelten zusätzlich die Angebote mit „Feiertag“. Es zählt der Tag, an dem das Essen rausgeht.</p>
      ${holidays.length ? `<ul class="setrows" aria-labelledby="h-holidays">${holidays.map(holidayRow).join('')}</ul>` : '<p class="panel__hint">Noch kein Feiertag eingetragen.</p>'}
      <form class="sheet__group" aria-labelledby="h-holiday-new" novalidate data-holiday-form>
        <h3 id="h-holiday-new">Neuer Feiertag</h3>
        ${O.field({ id: 'h-date', bind: 'hdate', label: 'Datum', type: 'date', value: hf.date, error: hf.error, readonly: hf.busy }).replace('id="h-date"', 'id="h-date" aria-required="true"')}
        ${O.field({ id: 'h-label', bind: 'hlabel', label: 'Bezeichnung', opt: true, value: hf.label, maxlength: 60, hint: 'Höchstens 60 Zeichen, zum Beispiel Ostermontag.', readonly: hf.busy })}
        ${why() ? `<p class="blocked">${esc(why())}</p>` : ''}
        ${hf.busy ? O.btn({ label: 'Wird eingetragen…', act: 'holidaysave', icon: 'plus' }).replace('<button ', '<button aria-busy="true" ') : O.btn({ label: 'Feiertag eintragen', act: 'holidaysave', icon: 'plus', why: why() })}
      </form>
      <p class="panel__hint">Geschlossen an einem Feiertag? Das trägst du unter Öffnungszeiten ein.</p>
    </section>`;
  const SENDING_WHY = 'Der Feiertag wird gerade gespeichert.';
  // Eintragen auch per Enter, wie in einem Formular.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || (e.target.id !== 'h-date' && e.target.id !== 'h-label')) return;
    e.preventDefault();
    document.querySelector('[data-act="holidaysave"]')?.click();
  });
  const holidayActs = () => ({
    holidaysave() {
      // Im Produkt prüft der Server: schon eingetragen, vergangen, mehr als zwei Jahre voraus.
      if (hf.busy) return 'holidaysave';
      if (!hf.date) hf.error = 'Bitte ein vollständiges Datum wählen.';
      else if (holidays.some((h) => h.date === hf.date)) hf.error = 'Dieser Tag ist schon als Feiertag eingetragen.';
      else hf.error = null;
      if (hf.error) {
        app.say(hf.error);
        return 'h-date';
      }
      const id = `h${Date.now()}`;
      holidays.push({ id, date: hf.date, label: hf.label.trim() || null });
      holidays.sort((a, b) => a.date.localeCompare(b.date));
      app.toast(`Feiertag ${F.dateSpoken(hf.date)} eingetragen. Angebote mit „Feiertag“ gelten an diesem Tag zusätzlich.`);
      Object.assign(hf, { date: '', label: '' });
      return `hremove-${id}`;
    },
    holidayask({ id }) {
      hf.confirm = id;
      return `hyes-${id}`;
    },
    holidaycancel({ id }) {
      hf.confirm = null;
      return `hremove-${id}`;
    },
    holidayremove({ id }) {
      const h = holidays.find((x) => x.id === id);
      holidays.splice(holidays.indexOf(h), 1);
      hf.confirm = null;
      app.toast(`Feiertag ${F.dateSpoken(h.date)} entfernt.`);
      return 'h-date';
    },
  });

  const render = () => `
    ${O.head({ title: 'Angebote', sub: 'Tagespreise, Kombis und Feiertage' })}
    <main class="page">
      ${notes()}
      ${listPanel()}
      ${K.panel()}
      ${ui.error ? '' : holidayPanel()}
    </main>
    ${ui.sheet?.kind === 'offer' ? offerSheet() : ''}
    ${ui.sheet?.kind === 'combo' ? K.sheet() : ''}`;

  // ---------- Prüfen und Speichern (im Produkt entscheidet der Server) ----------
  const validate = (f) => {
    const e = {};
    if (!f.name.trim()) e.name = 'Bitte einen Namen eingeben, zum Beispiel Pizzatag.';
    const price = O.cents(f.price);
    if (price === null || price === 0) e.price = 'Bitte einen Preis eingeben, zum Beispiel 6,50.';
    if (!f.days.length && !f.holidays) e.days = 'Bitte mindestens einen Tag oder „Feiertag“ wählen.';
    if (!f.types.length) e.types = 'Bitte mindestens eine Bestellart wählen.';
    if (!f.mode) e.mode = 'Bitte wählen: ganze Kategorie oder einzelne Gerichte.';
    if (f.mode === 'category' && !f.id) {
      if (!f.cat) e.cat = 'Bitte eine Kategorie wählen.';
      else if (F.sizesOf(f.cat).length && !f.size) e.size = 'Bitte eine Größe wählen.';
    }
    if (f.mode === 'items') {
      if (!f.items.length) e.items = 'Bitte mindestens ein Gericht wählen.';
      for (const x of f.items)
        if (x.sizes && !x.sizes.length) e[`isize-${x.id}`] = `Für Nr. ${F.itemById(x.id).no} eine Größe wählen oder „Jede Größe“.`;
    }
    return e;
  };
  if (s === 'fehlt') ui.sheet.errors = validate(ui.sheet);
  const firstError = (f, e) => {
    if (e.name) return 'o-name';
    if (e.price) return 'o-price';
    if (e.days) return 'day-all';
    if (e.types) return 'type-delivery';
    if (e.mode) return 'mode-category';
    if (e.cat) return `cat-${F.categories[0].id}`;
    if (e.size) return `size-${F.sizesOf(f.cat)[0]}`;
    if (e.items) return 'o-q';
    const k = Object.keys(e).find((x) => x.startsWith('isize-'));
    return k ? `${k}-any` : 'o-name';
  };

  // Ansage der Treffer erst nach einer Pause, nie mit dem Suchbegriff; die Warnung nur, wenn sie sich ändert.
  let hitTimer;
  let weakTimer;
  let lastWeak = ui.sheet ? weakOf(ui.sheet).join(', ') : '';
  // Text zur Warnung, nur wenn sie sich seit der letzten Ansage geändert hat; sonst leer.
  const weakChange = () => {
    const f = ui.sheet;
    const weak = f ? weakOf(f).join(', ') : '';
    if (weak === lastWeak) return '';
    const was = lastWeak;
    lastWeak = weak;
    if (weak) return `Hinweis: Wirkt für Nr. ${weak} nicht. Speichern geht trotzdem.`;
    return was ? 'Hinweis entfällt: Das Angebot wirkt für alle gewählten Gerichte.' : '';
  };
  // Eine Ansage je Handlung: die eigene Meldung und, falls geändert, die Warnung.
  const tell = (msg = '') => {
    const text = [msg, weakChange()].filter(Boolean).join(' ');
    if (text) app.say(text);
  };
  const listOfSearch = (f) => (f.mode === 'category' ? F.items.filter((i) => i.cat === f.cat) : F.items);

  const app = O.mount({
    ui,
    render,
    onInput(key, value, input) {
      // Die Zeile „Neuer Feiertag“ liegt auf der Seite, nicht im Blatt.
      if (key === 'hdate' || key === 'hlabel') {
        hf[key === 'hdate' ? 'date' : 'label'] = value;
        if (key === 'hdate') hf.error = null;
        return;
      }
      const f = ui.sheet;
      if (!f) return;
      if (f.kind === 'combo') return K.onInput(key, value, input);
      f[key] = value;
      if (key === 'q' || key === 'price') {
        // Neu zeichnen ersetzt das Feld; der Cursor bleibt, wo er war.
        const at = input.selectionStart;
        app.paint(key === 'q' ? 'o-q' : 'o-price');
        document.getElementById(key === 'q' ? 'o-q' : 'o-price')?.setSelectionRange(at, at);
      }
      if (key === 'price') {
        clearTimeout(weakTimer);
        weakTimer = setTimeout(() => tell(), 400);
      }
      if (key === 'q') {
        clearTimeout(hitTimer);
        hitTimer = setTimeout(() => {
          if (!ui.sheet?.q.trim()) return;
          const n = F.search(ui.sheet.q, listOfSearch(ui.sheet)).length;
          app.say(n ? `${n} Treffer` : 'Kein Treffer');
        }, 400);
      }
    },
    acts: {
      reload() {
        ui.error = false;
        app.toast('Angebote geladen.');
        return 'newoffer';
      },
      newoffer() {
        ui.saved = null;
        openOffer(null, 'newoffer');
        lastWeak = '';
        return 'o-name';
      },
      edit({ id, focusKey }) {
        ui.saved = null;
        openOffer(id, focusKey);
        lastWeak = weakOf(ui.sheet).join(', ');
        return 'sheetclose';
      },
      toggle({ id, focusKey }) {
        const o = offers.find((x) => x.id === id);
        o.active = !o.active;
        ui.saved = null;
        app.toast(`${o.name} ist jetzt ${o.active ? 'an' : 'aus'}. Gilt ab der nächsten Bestellung.`);
        return focusKey;
      },
      sheettoggle() {
        const o = offers.find((x) => x.id === ui.sheet.id);
        o.active = !o.active;
        ui.sheet.active = o.active;
        app.toast(`${o.name} ist jetzt ${o.active ? 'an' : 'aus'}. Gilt ab der nächsten Bestellung.`);
        return 'sheettoggle';
      },
      holidays({ focusKey }) {
        const f = ui.sheet;
        f.holidays = !f.holidays;
        delete f.errors.days;
        return focusKey;
      },
      ...holidayActs(),
      alldays() {
        const f = ui.sheet;
        f.days = f.days.length === 7 ? [] : [...ALL_DAYS];
        delete f.errors.days;
        return 'day-all';
      },
      day({ day, focusKey }) {
        const f = ui.sheet;
        f.days = f.days.includes(day) ? f.days.filter((d) => d !== day) : ALL_DAYS.filter((d) => d === day || f.days.includes(d));
        delete f.errors.days;
        return focusKey;
      },
      type({ type, focusKey }) {
        const f = ui.sheet;
        f.types = f.types.includes(type) ? f.types.filter((t) => t !== type) : F.TYPES.map(([k]) => k).filter((k) => k === type || f.types.includes(k));
        delete f.errors.types;
        return focusKey;
      },
      active({ on, focusKey }) {
        ui.sheet.active = on === 'yes';
        return focusKey;
      },
      // Die Auswahl der anderen Art bleibt erhalten; gespeichert wird nur die gewählte Art.
      mode({ mode, focusKey }) {
        const f = ui.sheet;
        let msg = '';
        if (f.mode !== mode) {
          f.mode = mode;
          f.q = '';
          const kept = mode === 'items' ? f.items.length : f.except.length + (f.cat ? 1 : 0);
          if (kept) msg = 'Die Auswahl von vorhin ist noch da.';
        }
        delete f.errors.mode;
        tell(msg);
        return focusKey;
      },
      cat({ cat, focusKey }) {
        const f = ui.sheet;
        if (f.cat !== cat) {
          if (f.cat) {
            f.sizeBy[f.cat] = f.size;
            f.exceptBy[f.cat] = f.except;
          }
          Object.assign(f, { cat, size: f.sizeBy[cat] ?? null, except: f.exceptBy[cat] ?? [], q: '' });
        }
        delete f.errors.cat;
        tell(f.except.length ? `${f.except.length} Ausnahmen von vorhin sind noch da.` : '');
        return focusKey;
      },
      size({ size, focusKey }) {
        ui.sheet.size = size;
        delete ui.sheet.errors.size;
        tell();
        return focusKey;
      },
      except({ id, focusKey }) {
        ui.sheet.except.push(id);
        tell(`Nr. ${F.itemById(id).no} ausgenommen.`);
        return focusKey;
      },
      unexcept({ id, focusKey }) {
        const f = ui.sheet;
        f.except = f.except.filter((x) => x !== id);
        tell(`Nr. ${F.itemById(id).no} gehört wieder dazu.`);
        // Die Zeile oben verschwindet; der Fokus geht ins Suchfeld, das bleibt.
        return focusKey.startsWith('hit-') ? focusKey : 'o-q';
      },
      addpick({ id, focusKey }) {
        const f = ui.sheet;
        f.items.push({ id, sizes: null });
        delete f.errors.items;
        tell(`Nr. ${F.itemById(id).no} hinzugefügt, jede Größe.`);
        return focusKey;
      },
      unpick({ id, focusKey }) {
        const f = ui.sheet;
        f.items = f.items.filter((x) => x.id !== id);
        delete f.errors[`isize-${id}`];
        tell(`Nr. ${F.itemById(id).no} entfernt.`);
        return focusKey.startsWith('hit-') ? focusKey : 'o-q';
      },
      isize({ id, size, focusKey }) {
        const x = ui.sheet.items.find((y) => y.id === id);
        if (!size) x.sizes = null;
        else {
          const cur = x.sizes ?? [];
          x.sizes = cur.includes(size) ? cur.filter((z) => z !== size) : F.itemSizes(F.itemById(id)).filter((z) => z === size || cur.includes(z));
        }
        delete ui.sheet.errors[`isize-${id}`];
        tell();
        return focusKey;
      },
      removeask() {
        ui.sheet.remove = true;
        return 'sheetclose';
      },
      removeoff() {
        const o = offers.find((x) => x.id === ui.sheet.id);
        o.active = false;
        const back = `toggle-${o.id}`;
        ui.sheet = null;
        app.toast(`${o.name} ist jetzt aus. Gilt ab der nächsten Bestellung.`);
        return back;
      },
      removeyes() {
        const o = offers.find((x) => x.id === ui.sheet.id);
        offers.splice(offers.indexOf(o), 1);
        ui.sheet = null;
        app.toast(`${o.name} entfernt. Ab der nächsten Bestellung gilt der Kartenpreis.`);
        return 'newoffer';
      },
      save() {
        const f = ui.sheet;
        const e = validate(f);
        f.errors = e;
        if (Object.keys(e).length) {
          app.say(`${Object.keys(e).length === 1 ? 'Eine Angabe fehlt' : `${Object.keys(e).length} Angaben fehlen`}. ${Object.values(e)[0]}`);
          return firstError(f, e);
        }
        const next = {
          name: f.name.trim(),
          price: O.cents(f.price),
          days: [...f.days],
          holidays: f.holidays,
          types: [...f.types],
          pick: f.mode === 'category' ? { kind: 'category', cat: f.cat, size: f.size, except: [...f.except] } : { kind: 'items', items: f.items.map((x) => ({ id: x.id, sizes: x.sizes })) },
        };
        let id = f.id;
        if (id) Object.assign(offers.find((x) => x.id === id), next);
        else {
          id = `of${Date.now()}`;
          offers.push({ id, active: f.active, ...next });
        }
        ui.sheet = null;
        ui.saved = next.name;
        app.toast(`${next.name} gespeichert. Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.`);
        return `edit-${id}`;
      },
      ...K.acts,
    },
  });
  // Vorführ-Zustände mit Meldung im Blatt: Fokus auf das Feld bzw. den Hinweis, eine Ansage.
  const start = K.initialFocus();
  if (start) {
    document.querySelector(`[data-focus-key="${start.key}"]`)?.focus();
    if (start.say) app.say(start.say);
  }

  // Rückfrage beim Entfernen: „Zurück“, Schleier und Escape führen ins Formular zurück, nicht aus dem Blatt. Läuft in
  // der Einfangphase vor dem gemeinsamen Gerüst, das sonst das ganze Blatt schließt.
  const backToForm = () => {
    ui.sheet.remove = false;
    app.paint('removeask');
  };
  window.addEventListener(
    'click',
    (e) => {
      if (!ui.sheet?.remove || !e.target.closest?.('[data-act="sheetclose"]')) return;
      e.preventDefault();
      e.stopPropagation();
      backToForm();
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      const f = ui.sheet;
      if (!f) return;
      if (e.key === 'Escape') {
        if (f.remove) {
          e.preventDefault();
          e.stopPropagation();
          backToForm();
          return;
        }
        // Escape im Suchfeld leert zuerst die Suche; erst das nächste Escape schließt das Blatt.
        if (e.target.id === 'o-q' && f.q) {
          e.preventDefault();
          e.stopPropagation();
          f.q = '';
          app.paint('o-q');
          app.say('Suche geleert.');
        }
        return;
      }
      // Pfeiltasten in einer Einfachwahl: nächste Option wählen, wie bei Optionsfeldern üblich.
      const r = e.target.closest?.('[role="radio"]');
      if (!r) return;
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'first', End: 'last' };
      if (!(e.key in keys)) return;
      const all = [...r.closest('[role="radiogroup"]').querySelectorAll('[role="radio"]')];
      const at = all.indexOf(r);
      const step = keys[e.key];
      const next = step === 'first' ? all[0] : step === 'last' ? all.at(-1) : all[(at + step + all.length) % all.length];
      e.preventDefault();
      if (next !== r) next.click();
    },
    true,
  );

  // Fehler an Name und Preis verschwinden beim Verlassen des Feldes, sobald die Eingabe passt. Ohne Neuzeichnen,
  // damit ein Tipp auf den nächsten Knopf nicht ins Leere geht.
  document.addEventListener('focusout', (e) => {
    const f = ui.sheet;
    const id = e.target.id;
    if (!f || (id !== 'o-name' && id !== 'o-price')) return;
    const key = id === 'o-name' ? 'name' : 'price';
    if (!f.errors[key] || validate(f)[key]) return;
    delete f.errors[key];
    e.target.removeAttribute('aria-invalid');
    const rest = (e.target.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter((x) => x && x !== `${id}-err`)
      .join(' ');
    if (rest) e.target.setAttribute('aria-describedby', rest);
    else e.target.removeAttribute('aria-describedby');
    document.getElementById(`${id}-err`)?.remove();
  });
})();
