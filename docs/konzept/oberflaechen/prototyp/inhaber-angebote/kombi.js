// Prototyp K10 · Inhaber · Angebote · Kombis (ADR 0065, Nachtrag 2026-11-19; AP-183). Eine Kombi bündelt mehrere
// Gerichte zu einem Preis, etwa „2 große Pizzen, Salat, Cola“. Sie steht in einem eigenen Abschnitt unter den
// Tagespreisen mit eigenem Knopf „Kombi anlegen“ (Sirat 2026-11-20). Je Bestandteil: Anzahl, Auswahl der Gerichte wie
// beim Tagespreis (ganze Kategorie in einer Größe mit Ausnahmen oder einzelne Gerichte mit Größen) und inklusive Beläge
// je Stück — Zahl und welche Extras als Belag zählen, nur als Chips aus den Extras der gewählten Gerichte, kein freier
// Text (Sirat 2026-11-20). Anders als beim Tagespreis ersetzt Speichern alle Bestandteile als Ganzes, deshalb bleibt
// auch die Art der Auswahl änderbar. An/aus und Entfernen wie beim Tagespreis. Ob die Kombi gilt, entscheidet im
// Produkt der Server; die Seite warnt nur. Wird von render.js aufgerufen und teilt dessen Blatt, Leiste und Ansage.
(function () {
  window.fluvoComboPage = (ctx) => {
    const { s, ui, why, I, O, M, F, esc, chip, radios, errorText, labelled, pricesOf, itemLabel, daysGroup, typesGroup, TODAY_KEY } = ctx;
    const app = () => ctx.app();
    const MAX = F.MAX_COMBO_PIECES;

    // Eigene Kopie, damit Vorführ-Zustände immer gleich aussehen.
    const combos = s === 'kombi-leer' ? [] : F.combos.map((c) => structuredClone(c));
    if (s === 'kombi-warnungen') combos.push(...F.comboWarnings.map((c) => structuredClone(c)));
    // Die Kombis kommen über einen eigenen Leseweg; sie können laden oder scheitern, während die Tagespreise da sind.
    ui.comboLoad = s === 'kombi-laden' ? 'loading' : s === 'kombi-fehler' ? 'failed' : 'ready';
    if (s === 'kombi-offline') ui.online = false;
    if (s === 'kombi-gespeichert') ui.saved = 'Familienkombi';

    const LOADING_WHY = 'Die Kombis werden gerade geladen.';
    const FAILED_WHY = 'Die Kombis sind nicht geladen. Erst erneut versuchen, dann ändern.';
    const kwhy = () => why() ?? (ui.comboLoad === 'loading' ? LOADING_WHY : ui.comboLoad === 'failed' ? FAILED_WHY : null);
    const SAVED_RULE = 'Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten Kombi und Preis.';
    const UNCLEAR =
      'Keine sichere Antwort vom Server. Unverändert noch einmal anlegen ist gefahrlos. Vor einer Änderung bitte in der Liste prüfen, ob die Kombi schon angelegt ist.';
    const CHANGED_AFTER_UNCLEAR =
      'Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam. Bitte erst in der Liste prüfen, ob die Kombi schon da ist. Dann noch einmal „Anlegen“.';
    const MIN_QTY_WHY = 'Mindestens 1 Stück. Zum Weglassen den Bestandteil entfernen.';
    const FULL_WHY = `Höchstens ${MAX} Stück je Kombi.`;
    const MIN_INCL_WHY = 'Weniger als 0 geht nicht.';
    const MAX_INCL_WHY = `Höchstens ${F.MAX_INCLUDED_TOPPINGS} Beläge inklusive je Stück.`;
    const SENDING_WHY = 'Die Kombi wird gerade gespeichert.';
    const NO_EXTRAS_WHY = 'Die gewählten Gerichte haben keine Extras.';
    // Unklarer Ausgang beim Ändern: Die Liste ist neu geladen, das Blatt behält, was der Inhaber geändert hat (wie beim
    // Tagespreis, offer-realign.ts in der App).
    const REALIGN_UNCLEAR =
      'Keine sichere Antwort vom Server. Der Stand ist neu geladen, die Änderung steht noch nicht darin. Bitte prüfen und noch einmal speichern.';

    const ALL_DAYS = F.DAYS.map(([k]) => k);
    const firstDay = (c) => (c.days.length ? Math.min(...c.days.map((d) => ALL_DAYS.indexOf(d))) : ALL_DAYS.length);
    const range = (r) => (r.min === r.max ? M.euro(r.min) : `${M.euro(r.min)} bis ${M.euro(r.max)}`);
    const gapsOf = (parts) => parts.map((p, i) => ({ i, title: p.pick ? F.partGap(p) : null })).filter((g) => g.title);

    // ---------- Formular eines Bestandteils ----------
    const blankPart = () => ({ qty: 1, incl: 0, toppings: [], mode: null, cat: null, size: null, except: [], items: [], sizeBy: {}, exceptBy: {} });
    const partForm = (p) => ({
      qty: p.qty,
      incl: p.incl,
      toppings: [...p.toppings],
      mode: p.pick.kind,
      cat: p.pick.kind === 'category' ? p.pick.cat : null,
      size: p.pick.kind === 'category' ? p.pick.size : null,
      except: p.pick.kind === 'category' ? [...p.pick.except] : [],
      items: p.pick.kind === 'items' ? p.pick.items.map((x) => ({ id: x.id, sizes: x.sizes ? [...x.sizes] : null })) : [],
      sizeBy: {},
      exceptBy: {},
    });
    const pickOf = (p) =>
      p.mode === 'category' ? { kind: 'category', cat: p.cat, size: p.size, except: [...p.except] } : p.mode === 'items' ? { kind: 'items', items: p.items.map((x) => ({ id: x.id, sizes: x.sizes ? [...x.sizes] : null })) } : null;
    // Haben die gewählten Gerichte keine Extras (und ist kein Belag eingetragen), gibt es nichts inklusive: Gespeichert
    // und angezeigt wird 0, das Blatt sagt es (`noExtras`). So lehnt der Server nicht ab, weil ein Name fehlt.
    const noExtras = (p) => {
      const pick = pickOf(p);
      return Boolean(pick) && F.covered(pick).length > 0 && !F.toppingChoices(pick).length && !p.toppings.length;
    };
    const partOf = (p) => ({ qty: p.qty, incl: noExtras(p) ? 0 : p.incl, toppings: [...p.toppings], pick: pickOf(p) });
    const formParts = (f) => f.parts.map(partOf);

    // ---------- Blatt öffnen ----------
    const openCombo = (id, back, extra = {}) => {
      const c = id ? combos.find((x) => x.id === id) : null;
      ui.sheet = {
        kind: 'combo',
        id,
        back,
        title: c?.name ?? 'Neue Kombi',
        name: c?.name ?? '',
        price: O.euroInput(c?.price),
        days: c ? [...c.days] : [],
        holidays: c?.holidays ?? false,
        types: c ? [...c.types] : ['delivery', 'pickup', 'takeaway'],
        active: c?.active ?? true,
        parts: c ? c.parts.map(partForm) : [blankPart()],
        // Höchstens ein Bestandteil ist aufgeklappt; so bleibt das Blatt auf dem Handy kurz und die Suche eindeutig.
        open: c ? null : 0,
        q: '',
        errors: {},
        remove: false,
        busy: false,
        unclear: null,
        // Hinweis nach einem unklaren Ändern; die Liste ist neu geladen.
        realign: null,
        // Der zuletzt entfernte Bestandteil, bis zur nächsten Handlung zurückholbar.
        undo: null,
        ...extra,
      };
    };
    const pizzaPart = (over = {}) => ({ ...blankPart(), qty: 2, incl: 4, toppings: ['extra käse', 'champignons', 'peperoni', 'zwiebeln'], mode: 'category', cat: 'pizza', size: 'groß', except: ['o28'], ...over });
    const listPart = (items) => ({ ...blankPart(), mode: 'items', items });
    const filled = {
      name: 'Familienkombi',
      price: '25,90',
      days: ['fr', 'sa', 'so'],
      holidays: true,
      parts: [pizzaPart(), listPart([{ id: 'i53', sizes: null }]), listPart([{ id: 'o16', sizes: null }, { id: 'o17', sizes: null }])],
    };
    if (s === 'kombi-neu') openCombo(null, 'knew');
    if (s === 'kombi-bestandteil') openCombo(null, 'knew', { ...filled, open: 0 });
    if (s === 'kombi-bearbeiten' || s === 'kombi-offline') openCombo('k1', 'kedit-k1');
    if (s === 'kombi-hinweise')
      openCombo(null, 'knew', {
        ...filled,
        name: 'Großer Abend',
        price: '29,90',
        parts: [pizzaPart({ incl: 4, toppings: ['extra käse', 'champignons'] }), listPart([{ id: 'i53', sizes: null }]), listPart([{ id: 'o16', sizes: null }, { id: 'o17', sizes: null }])],
        open: 0,
      });
    if (s === 'kombi-fehlt') openCombo(null, 'knew', { name: '', price: '', parts: [blankPart(), { ...blankPart(), qty: 1, incl: 2, mode: 'items' }], open: null });
    if (s === 'kombi-abgelehnt') {
      // Während das Blatt offen war, hat jemand in der Speisekarte den Preis für Nr. 28 groß gelöscht. Nur in diesem
      // Vorführ-Zustand und nur auf dieser Seite.
      const calzone = F.itemById('o28');
      calzone.variants = calzone.variants.filter((v) => v.name !== 'groß');
    }
    if (s === 'kombi-abgelehnt')
      openCombo(null, 'knew', {
        ...filled,
        name: 'Pizza-Abend',
        price: '22,90',
        parts: [
          { ...listPart([{ id: 'i23', sizes: ['groß'] }, { id: 'i23b', sizes: ['groß'] }, { id: 'o28', sizes: ['groß'] }]), qty: 2, incl: 2, toppings: ['extra käse', 'champignons'] },
          listPart([{ id: 'o16', sizes: null }]),
        ],
        open: 0,
        errors: {
          'c0-item-o28': 'Für Größe groß hat das Gericht keinen Preis mehr. Bitte „groß“ abwählen oder das Gericht entfernen.',
          form: 'Die Speisekarte wurde inzwischen geändert. Bestandteil 1 prüfen.',
        },
      });
    if (s === 'kombi-unklar') openCombo(null, 'knew', { ...filled, unclear: 'pending' });
    if (s === 'kombi-unklar-aendern')
      openCombo('k1', 'kedit-k1', { name: 'Familienkombi XL', price: '24,90', realign: REALIGN_UNCLEAR });
    if (s === 'kombi-senden') openCombo(null, 'knew', { ...filled, busy: true });
    if (s === 'kombi-entfernen') openCombo('k1', 'kedit-k1', { remove: true });
    if (ui.sheet?.kind === 'combo' && ui.sheet.unclear) ui.sheet.unclear = snapshot(ui.sheet);
    // Was nach einem unklaren Anlegen gesendet wurde; eine geänderte Eingabe legte sonst still eine zweite Kombi an.
    function snapshot(f) {
      return JSON.stringify([f.name.trim(), O.cents(f.price), f.days, f.holidays, f.types, f.active, formParts(f)]);
    }

    // ---------- Prüfen (im Produkt entscheidet der Server) ----------
    const validate = (f) => {
      const e = {};
      if (!f.name.trim()) e.name = 'Bitte einen Namen eingeben, zum Beispiel Familienkombi.';
      const price = O.cents(f.price);
      if (price === null || price === 0) e.price = 'Bitte einen Kombipreis eingeben, zum Beispiel 25,90.';
      if (!f.days.length && !f.holidays) e.days = 'Bitte mindestens einen Tag oder „Feiertag“ wählen.';
      if (!f.types.length) e.types = 'Bitte mindestens eine Bestellart wählen.';
      if (!f.parts.length) e.parts = 'Bitte mindestens einen Bestandteil hinzufügen.';
      f.parts.forEach((p, i) => {
        const k = `c${i}`;
        if (!p.mode) e[`${k}-mode`] = 'Bitte wählen: ganze Kategorie oder einzelne Gerichte.';
        if (p.mode === 'category') {
          if (!F.catById(p.cat)) e[`${k}-cat`] = 'Bitte eine Kategorie wählen.';
          else if (F.sizesOf(p.cat).length && !p.size) e[`${k}-size`] = 'Bitte eine Größe wählen.';
        }
        if (p.mode === 'items') {
          if (!p.items.length) e[`${k}-items`] = 'Bitte mindestens ein Gericht wählen.';
          for (const x of p.items) if (x.sizes && !x.sizes.length) e[`${k}-isize-${x.id}`] = `Für Nr. ${F.itemById(x.id).no} eine Größe wählen oder „Jede Größe“.`;
        }
        if (p.incl > 0 && !p.toppings.length && !noExtras(p))
          e[`${k}-tops`] = F.toppingChoices(pickOf(p)).length
            ? 'Bitte die Beläge wählen, die inklusive sind, oder 0 inklusive einstellen.'
            : 'Erst die Gerichte wählen, dann die Beläge, oder 0 inklusive einstellen.';
      });
      return e;
    };
    if (s === 'kombi-fehlt') ui.sheet.errors = validate(ui.sheet);

    const PART_ORDER = ['mode', 'cat', 'size', 'items', 'isize', 'item', 'tops'];
    const partKey = (k) => {
      const m = /^c(\d+)-([a-z]+)(?:-(.+))?$/.exec(k);
      return m ? { i: Number(m[1]), what: m[2], id: m[3] ?? null } : null;
    };
    const partErrors = (f, i) => Object.keys(f.errors).filter((k) => partKey(k)?.i === i);
    const errorOrder = (f) =>
      ['name', 'price', 'days', 'types', 'parts'].filter((k) => f.errors[k]).concat(
        Object.keys(f.errors)
          .filter((k) => partKey(k))
          .sort((a, b) => partKey(a).i - partKey(b).i || PART_ORDER.indexOf(partKey(a).what) - PART_ORDER.indexOf(partKey(b).what)),
      );
    const focusOf = (f, k) => {
      const fixed = { name: 'c-name', price: 'c-price', days: 'day-all', types: 'type-delivery', parts: 'kadd' };
      if (fixed[k]) return fixed[k];
      const { i, what, id } = partKey(k);
      const p = f.parts[i];
      if (what === 'mode') return `kmode-${i}-category`;
      if (what === 'cat') return `kcat-${i}-${F.categories[0].id}`;
      if (what === 'size') return `ksize-${i}-${F.sizesOf(p.cat)[0]}`;
      if (what === 'items') return 'c-q';
      if (what === 'isize' || what === 'item') return F.itemSizes(F.itemById(id)).length ? `kisize-${i}-${id}-any` : `kunpick-${i}-${id}`;
      // Belag-Fehler: der erste Chip; gibt es keine Chips, „Ein Belag weniger“ (dort steht der Fehler im Namen).
      const first = F.toppingChoices(pickOf(p))[0];
      return first ? `ktop-${i}-${first.key}` : `ktopdec-${i}`;
    };
    const spoken = (f, k) => {
      const pk = partKey(k);
      return `${pk ? `Bestandteil ${pk.i + 1}: ` : ''}${f.errors[k]}`;
    };

    // ---------- Liste ----------
    const notToday = (c) => c.active && !c.days.includes(TODAY_KEY);
    const onWord = (c) => (c.active ? `an${notToday(c) ? ' · gilt heute nicht' : ''}` : 'aus');
    const stateWord = (c) => {
      if (gapsOf(c.parts).length) return `<span class="ocard__state ocard__state--warn">${I('alert')}unvollständig · ${onWord(c)}</span>`;
      if (F.priceCheck(c.price, c.parts)?.kind === 'never') return `<span class="ocard__state ocard__state--warn">${I('alert')}nicht günstiger als die Karte · ${onWord(c)}</span>`;
      return c.active ? `<span class="ocard__state">${I('check')}${onWord(c)}</span>` : `<span class="ocard__state">${I('minus')}aus</span>`;
    };
    const warn = (title, text) => `<div class="note note--warning">${I('alert')}<div><b>${esc(title)}</b><span>${esc(text)}</span></div></div>`;
    const priceWarn = (check, price, tail = '') => {
      if (!check) return '';
      if (check.kind === 'never')
        return warn('Nicht günstiger als die Karte', `Einzeln kosten die Gerichte höchstens ${M.euro(check.range.max)}. Die Annahme kann die Kombi so nicht wählen.${tail}`);
      return warn(
        'Nicht bei jeder Wahl günstiger',
        `Einzeln kosten die Gerichte ${range(check.range)}. Kostet die Wahl einzeln nicht mehr als ${M.euro(price)}, lässt sich die Kombi nicht wählen.${tail}`,
      );
    };
    // Hinweise zu den inklusiven Belägen eines Bestandteils; sie sperren nichts.
    const toppingWarnings = (part, label = '') => {
      const out = [];
      const stale = F.staleToppings(part);
      const valid = part.toppings.length - stale.length;
      if (part.incl > 0 && valid > 0 && valid < part.incl)
        out.push(warn(`${label}Weniger Beläge gewählt als inklusive`, `${part.incl} inklusive, aber nur ${valid} gewählt: Der Gast bekommt höchstens ${valid} gratis.`));
      if (part.incl === 0 && part.toppings.length) out.push(warn(`${label}Beläge gewählt, aber 0 inklusive`, 'Es ist nichts gratis. Zahl erhöhen oder die Beläge abwählen.'));
      for (const t of stale)
        out.push(warn(`${label}„${F.toppingDisplay(t)}“ gibt es bei keinem Gericht dieses Bestandteils`, 'Dieser Belag kostet deshalb wieder Aufpreis. Abwählen oder in der Speisekarte prüfen.'));
      return out.join('');
    };
    // Dieselben Hinweise als Liste von [Titel, Text], für die kompakte Zeile in der Liste.
    const partIssues = (part) => {
      const out = [];
      const gap = part.pick ? F.partGap(part) : null;
      if (gap) out.push([`Unvollständig: ${gap}`, 'Die Kombi wirkt deshalb nicht. Unter „Bearbeiten“ neu wählen oder den Bestandteil entfernen.']);
      const stale = F.staleToppings(part);
      const valid = part.toppings.length - stale.length;
      if (part.incl > 0 && valid > 0 && valid < part.incl)
        out.push(['Weniger Beläge gewählt als inklusive', `${part.incl} inklusive, aber nur ${valid} gewählt: Der Gast bekommt höchstens ${valid} gratis.`]);
      if (part.incl === 0 && part.toppings.length) out.push(['Beläge gewählt, aber 0 inklusive', 'Es ist nichts gratis. Zahl erhöhen oder die Beläge abwählen.']);
      for (const t of stale) out.push([`„${F.toppingDisplay(t)}“ gibt es bei keinem Gericht dieses Bestandteils`, 'Dieser Belag kostet deshalb wieder Aufpreis. Abwählen oder in der Speisekarte prüfen.']);
      return out;
    };
    // Je Bestandteil eine Zeile zum Aufklappen, damit die Karte bei 360 px kurz bleibt; der Zustand steht als Wort davor.
    // Was offen ist, bleibt beim Neuzeichnen offen.
    const openIssues = new Set();
    const issueLine = (c, p, i) => {
      const issues = partIssues(p);
      if (!issues.length) return '';
      const id = `${c.id}-${i}`;
      const what = issues.length === 1 ? issues[0][0] : `${issues[0][0]} · ${issues.length - 1} ${issues.length === 2 ? 'weiterer Hinweis' : 'weitere Hinweise'}`;
      return `<details class="kwarn" data-issue="${esc(id)}"${openIssues.has(id) ? ' open' : ''}>
          <summary data-focus-key="kwarn-${esc(id)}">${I('alert')}<span><b>Bestandteil ${i + 1}:</b> ${esc(what)}</span>${I('chevron')}</summary>
          <ul class="kwarn__list">${issues.map(([t, x]) => `<li><b>${esc(t)}</b> ${esc(x)}</li>`).join('')}</ul>
        </details>`;
    };
    document.addEventListener(
      'toggle',
      (e) => {
        const id = e.target.dataset?.issue;
        if (!id) return;
        if (e.target.open) openIssues.add(id);
        else openIssues.delete(id);
      },
      true,
    );

    const card = (c) => {
      const gaps = gapsOf(c.parts);
      const r = F.comboRange(c.parts);
      return `<li class="ocard">
        <div class="ocard__head">
          <h3 class="ocard__name">${esc(c.name)}</h3>
          ${stateWord(c)}
        </div>
        <p class="ocard__price">${M.euro(c.price)}<span> für alles</span></p>
        <dl class="ocard__vals">
          <div><dt>Tage</dt><dd>${esc(F.daysText(c.days, c.holidays))}${notToday(c) ? ' · Gilt heute nicht' : ''}</dd></div>
          <div><dt>Bestellarten</dt><dd>${esc(F.typesText(c.types))}</dd></div>
          <div class="ocard__wide"><dt>Bestandteile · ${F.piecesOf(c.parts)} Stück</dt><dd>${esc(F.comboText(c.parts))}</dd></div>
          ${r ? `<div class="ocard__wide"><dt>Einzeln laut Karte</dt><dd>${range(r)} ohne Extras</dd></div>` : ''}
        </dl>
        ${gaps.length ? '' : priceWarn(F.priceCheck(c.price, c.parts), c.price)}
        ${c.parts.map((p, i) => issueLine(c, p, i)).join('')}
        <div class="ocard__acts">
          ${O.btn({ label: c.active ? 'Ausschalten' : 'Einschalten', act: 'ktoggle', data: { id: c.id }, key: `ktoggle-${c.id}`, why: kwhy(), srLabel: c.name })}
          ${O.btn({ label: 'Bearbeiten', act: 'kedit', data: { id: c.id }, key: `kedit-${c.id}`, popup: true, srLabel: c.name })}
        </div>
      </li>`;
    };
    // Unvollständige zuerst (nur dort ist etwas zu tun), dann nach Wochentag; nicht nach an/aus, damit nichts springt.
    const sorted = () => [...combos].sort((a, b) => gapsOf(b.parts).length - gapsOf(a.parts).length || firstDay(a) - firstDay(b) || a.name.localeCompare(b.name, 'de-DE'));

    const panel = () => {
      const head = (title) => `
        <div class="panel__head">
          <h2 id="h-combos">${title}</h2>
          ${O.btn({ label: 'Kombi anlegen', act: 'knew', icon: 'plus', why: kwhy(), popup: true })}
        </div>`;
      const section = (inner) => `<section class="panel" aria-labelledby="h-combos">${inner}</section>`;
      if (ui.error) return section(`${head('Kombis')}<p class="panel__hint">Noch nichts geladen. Oben „Erneut laden“ tippen.</p>`);
      if (ui.comboLoad === 'loading') return section(`${head('Kombis')}<p class="panel__hint" role="status">Kombis werden geladen…</p>`);
      if (ui.comboLoad === 'failed')
        return section(`${head('Kombis')}
          <div class="note note--error" role="alert">${I('error')}<div><b>Kombis nicht geladen</b><span>Der Server hat nicht geantwortet. Die Annahme kann die gespeicherten Kombis trotzdem wählen.</span></div><div class="note__acts">${O.btn({ label: 'Erneut versuchen', act: 'kreload', why: why() })}</div></div>`);
      if (!combos.length)
        return section(`${head('Noch keine Kombis')}
          <p>Eine Kombi bündelt mehrere Gerichte zu einem Preis, zum Beispiel zwei große Pizzen, einen Salat und eine Cola für 25,90 €.</p>
          <p class="panel__hint">Passt eine Bestellung, bekommt die Annahme die Kombi vorgeschlagen und wählt sie aus; vorgeschlagen wird sie nur, wenn der Gast damit spart.</p>`);
      const on = combos.filter((c) => c.active).length;
      return section(`${head(`Kombis · ${combos.length}`)}
        <p class="panel__hint">${on} von ${combos.length} an. Passt eine Bestellung, bekommt die Annahme die Kombi vorgeschlagen und wählt sie aus; es zählt der Tag, an dem das Essen rausgeht.</p>
        <ul class="ocards">${sorted().map(card).join('')}</ul>`);
    };

    // ---------- Blatt: Bestandteil ----------
    // Mengenwahl nach dem Baustein `.qty`: minus · Zahl · plus. Gesperrt mit Grund, nie stumm.
    const step = ({ act, i, dir, key, icon, sr, why: w }) =>
      `<button type="button" class="btn" data-act="${act}" data-i="${i}" data-dir="${dir}" data-focus-key="${key}"${w ? ` aria-disabled="true" data-why="${esc(w)}"` : ''}>${I(icon)}<span class="visually-hidden">${esc(sr)}${w ? `. Gesperrt. ${esc(w)}` : ''}</span></button>`;
    // Der aktuelle Wert steht im Namen der Gruppe („Anzahl 2“), dazu ein Fehler, der keinen eigenen Ort hat.
    const stepper = ({ i, label, labelId, value, act, keyPrefix, less, more, errId = null }) => `
      <div class="kpart__row">
        <span class="kpart__label" id="${labelId}">${esc(label)}</span>
        <div class="qty" role="group" aria-labelledby="${labelId} ${labelId}-n${errId ? ` ${errId}` : ''}">
          ${step({ act, i, dir: -1, key: `${keyPrefix}dec-${i}`, icon: 'minus', sr: less.sr, why: less.why })}
          <span class="qty__n" id="${labelId}-n">${value}</span>
          ${step({ act, i, dir: 1, key: `${keyPrefix}inc-${i}`, icon: 'plus', sr: more.sr, why: more.why })}
        </div>
      </div>`;
    // Auswahl-Kachel wie im Blatt „Angebot“, mit der Stelle des Bestandteils.
    const choice = ({ i, mode, icon, title, sub, on, tab }) => `
      <button type="button" class="choice" role="radio" data-act="kmode" data-i="${i}" data-mode="${mode}" data-focus-key="kmode-${i}-${mode}" aria-checked="${on}" tabindex="${tab ? 0 : -1}">
        <span class="choice__ic">${I(on ? 'check' : icon)}</span>
        <span class="choice__text"><b>${esc(title)}</b><span>${esc(sub)}</span></span>
      </button>`;

    const searchBox = (f, label, hint, errKey) => `<div class="search">
        <label class="field__label" for="c-q">${esc(label)}</label>
        <div class="search__box">${I('search')}<input class="search__input" id="c-q" type="search" data-bind="q" data-focus-key="c-q" placeholder="Nummer oder Name" value="${esc(f.q)}" autocomplete="off" aria-describedby="c-q-hint${f.errors[errKey] ? ` err-${errKey}` : ''}" /></div>
        <p class="field__hint" id="c-q-hint">${esc(hint)}</p>
      </div>`;
    const results = (f, list, row) => {
      if (!f.q.trim()) return '';
      const hits = F.search(f.q, list);
      if (!hits.length) return '<p class="panel__hint">Nichts gefunden.</p>';
      return `<ul class="setrows opicks" aria-label="Treffer">${hits.map(row).join('')}</ul>`;
    };

    const categoryPart = (f, p, i) => {
      const c = F.catById(p.cat);
      const sizes = c ? F.sizesOf(c.id) : [];
      const k = `c${i}`;
      const choose = `<div class="sheet__group">
          <p class="kpart__label" id="kc-${i}">Kategorie</p>
          <div class="chips" role="radiogroup"${labelled(f, `kc-${i}`, `${k}-cat`)}>${radios(
            F.categories.map((x) => ({ label: x.name, act: 'kcat', data: { i, cat: x.id }, key: `kcat-${i}-${x.id}`, on: p.cat === x.id })),
          )}</div>
          ${errorText(f, `${k}-cat`)}
        </div>
        ${
          c && sizes.length
            ? `<div class="sheet__group">
                <p class="kpart__label" id="ks-${i}">Größe</p>
                <div class="chips" role="radiogroup"${labelled(f, `ks-${i}`, `${k}-size`)}>${radios(
                  sizes.map((z) => ({ label: z, act: 'ksize', data: { i, size: z }, key: `ksize-${i}-${z}`, on: p.size === z })),
                )}</div>
                ${errorText(f, `${k}-size`)}
                <p class="panel__hint">Eine Größe je Bestandteil. Für „klein oder groß“ einzelne Gerichte wählen.</p>
              </div>`
            : c
              ? `<p class="panel__hint">${esc(c.name)} hat keine Größen: Jedes Gericht der Kategorie passt.</p>`
              : ''
        }`;
      if (!c) return choose;
      const inCat = F.items.filter((x) => x.cat === p.cat);
      const ex = p.except.map(F.itemById).filter(Boolean).sort(F.byNo);
      const exRow = (x) => `<li class="setrow">
          <div class="setrow__main"><b>${esc(itemLabel(x))}</b><span>gehört nicht dazu</span></div>
          <div class="setrow__acts">${O.btn({ label: 'Wieder aufnehmen', act: 'kunexcept', data: { i, id: x.id }, key: `kunex-${i}-${x.id}`, srLabel: itemLabel(x) })}</div>
        </li>`;
      const hitRow = (x) => {
        const out = p.except.includes(x.id);
        return `<li class="setrow">
          <div class="setrow__main"><b>${esc(itemLabel(x))}</b><span>${out ? 'ausgenommen' : `passt · Karte ${esc(pricesOf(x))}`}</span></div>
          <div class="setrow__acts">${out ? O.btn({ label: 'Wieder aufnehmen', act: 'kunexcept', data: { i, id: x.id }, key: `khit-${x.id}`, srLabel: itemLabel(x) }) : O.btn({ label: 'Ausnehmen', act: 'kexcept', data: { i, id: x.id }, key: `khit-${x.id}`, srLabel: itemLabel(x) })}</div>
        </li>`;
      };
      return `${choose}
        <div class="sheet__group">
          <p class="kpart__label" id="kx-${i}">Ausnahmen · ${ex.length}</p>
          ${ex.length ? `<ul class="setrows opicks" aria-labelledby="kx-${i}">${ex.map(exRow).join('')}</ul>` : '<p class="panel__hint">Keine: Jedes Gericht der Kategorie passt. Später angelegte Gerichte passen automatisch.</p>'}
          ${searchBox(f, 'Gericht ausnehmen', `Sucht nur in ${c.name}, zum Beispiel 28 oder Calzone.`, null)}
          ${results(f, inCat, hitRow)}
        </div>`;
    };

    const itemsPart = (f, p, i) => {
      const k = `c${i}`;
      const chosen = p.items.map((x) => ({ ...x, item: F.itemById(x.id) })).filter((x) => x.item);
      const chosenRow = ({ id, sizes, item }) => {
        // Größen mit Preis; eine gewählte Größe ohne Preis (die Karte wurde geändert) bleibt sichtbar und sagt es.
        const own = F.itemSizes(item);
        const shown = [...own, ...(sizes ?? []).filter((z) => !own.includes(z))];
        const err = f.errors[`${k}-isize-${id}`] ?? f.errors[`${k}-item-${id}`];
        const errId = f.errors[`${k}-isize-${id}`] ? `err-${k}-isize-${id}` : `err-${k}-item-${id}`;
        // Ohne Größenwahl hängt der Fehler am Knopf der Zeile, damit er beim Fokus vorgelesen wird.
        const remove = O.btn({ label: 'Entfernen', act: 'kunpick', data: { i, id }, key: `kunpick-${i}-${id}`, srLabel: itemLabel(item) });
        return `<li class="setrow opick">
          <div class="setrow__main"><b>${esc(itemLabel(item))}</b><span>Karte ${esc(pricesOf(item))}</span></div>
          <div class="setrow__acts">${err && !shown.length ? remove.replace('<button ', `<button aria-describedby="${errId}" `) : remove}</div>
          ${
            shown.length
              ? `<div class="opick__sizes">
                  <span class="visually-hidden" id="kisl-${i}-${id}">Größen für Nr. ${esc(item.no)}</span>
                  <div class="chips" role="group" aria-labelledby="kisl-${i}-${id}${err ? ` ${errId}` : ''}">
                    ${chip({ label: 'Jede Größe', act: 'kisize', data: { i, id, size: '' }, key: `kisize-${i}-${id}-any`, on: sizes === null })}
                    ${shown.map((z) => chip({ label: own.includes(z) ? z : `${z} · kein Preis`, act: 'kisize', data: { i, id, size: z }, key: `kisize-${i}-${id}-${z}`, on: Boolean(sizes?.includes(z)) })).join('')}
                  </div>
                </div>`
              : ''
          }
          ${err ? `<p class="field__error opick__err" id="${errId}">${esc(err)}</p>` : ''}
        </li>`;
      };
      const hitRow = (x) => {
        const on = p.items.some((y) => y.id === x.id);
        return `<li class="setrow">
          <div class="setrow__main"><b>${esc(itemLabel(x))}</b><span>${on ? 'schon gewählt' : `${esc(F.catById(x.cat)?.name ?? '')} · Karte ${esc(pricesOf(x))}`}</span></div>
          <div class="setrow__acts">${on ? O.btn({ label: 'Entfernen', act: 'kunpick', data: { i, id: x.id }, key: `khit-${x.id}`, srLabel: itemLabel(x) }) : O.btn({ label: 'Hinzufügen', act: 'kaddpick', data: { i, id: x.id }, key: `khit-${x.id}`, icon: 'plus', srLabel: itemLabel(x) })}</div>
        </li>`;
      };
      return `<div class="sheet__group">
          <p class="kpart__label" id="ki-${i}">Gerichte zur Wahl · ${chosen.length}</p>
          ${chosen.length ? `<ul class="setrows opicks" aria-labelledby="ki-${i}">${chosen.map(chosenRow).join('')}</ul>` : '<p class="panel__hint">Noch keins gewählt.</p>'}
          ${errorText(f, `${k}-items`)}
          <p class="panel__hint">Der Gast wählt eins davon je Stück, zum Beispiel Cola oder Fanta.</p>
        </div>
        <div class="sheet__group">
          ${searchBox(f, 'Gericht hinzufügen', 'Sucht in der ganzen Karte, zum Beispiel 16 oder Cola.', `${k}-items`)}
          ${results(f, F.items, hitRow)}
        </div>`;
    };

    const toppingPart = (f, p, i) => {
      const k = `c${i}`;
      const part = partOf(p);
      const choices = F.toppingChoices(part.pick);
      const stale = F.staleToppings(part);
      const hasDishes = part.pick && F.covered(part.pick).length > 0;
      const bare = noExtras(p);
      const showChips = hasDishes && (choices.length > 0 || stale.length > 0) && (part.incl > 0 || p.toppings.length > 0);
      const err = f.errors[`${k}-tops`];
      const list = () => {
        if (bare) return `<p class="panel__hint">${NO_EXTRAS_WHY} Es gibt hier keine inklusiven Beläge; gespeichert wird 0.</p>`;
        if (!hasDishes) return part.incl > 0 ? '<p class="panel__hint">Erst die Gerichte wählen, dann die Beläge.</p>' : '';
        if (!showChips) return '';
        // Ein Name, den es bei diesen Gerichten nicht gibt, steht mit Schreibweise der Karte da, wo bekannt; der
        // Vorlese-Name beginnt mit dem sichtbaren Text (WCAG 2.5.3).
        return `<p class="kpart__label" id="ktl-${i}">Welche Extras als Belag zählen · ${p.toppings.length} gewählt</p>
          <div class="chips" role="group"${labelled(f, `ktl-${i}`, `${k}-tops`)}>
            ${choices.map((c) => chip({ label: c.name, act: 'ktop', data: { i, t: c.key }, key: `ktop-${i}-${c.key}`, on: p.toppings.includes(c.key) })).join('')}
            ${stale
              .map((t) => {
                const label = `${F.toppingDisplay(t)} · nicht bei diesen Gerichten`;
                return chip({ label, sr: `${label}. Tippen wählt den Belag ab.`, act: 'ktop', data: { i, t }, key: `ktop-${i}-${t}`, on: true });
              })
              .join('')}
          </div>
          <p class="panel__hint">Nur Extras der gewählten Gerichte. Der Aufpreis eines weiteren Belags kommt aus der Karte.</p>`;
      };
      return `<div class="sheet__group">
          ${stepper({
            i,
            label: 'Beläge inklusive je Stück',
            labelId: `kt-${i}`,
            value: part.incl,
            act: 'ktopcount',
            keyPrefix: 'ktop',
            less: { sr: 'Ein Belag weniger', why: part.incl <= 0 ? MIN_INCL_WHY : null },
            more: { sr: 'Ein Belag mehr', why: bare ? NO_EXTRAS_WHY : part.incl >= F.MAX_INCLUDED_TOPPINGS ? MAX_INCL_WHY : null },
            errId: err && !showChips ? `err-${k}-tops` : null,
          })}
          <p class="panel__hint">Je Stück, zum Beispiel je Pizza. Nimmt der Gast mehr, sind die billigsten gratis; jeder weitere kostet den Aufpreis der Karte.</p>
          ${list()}
          ${errorText(f, `${k}-tops`)}
          ${toppingWarnings(part)}
        </div>`;
    };

    const partHead = (f, p, i) => {
      const errs = partErrors(f, i);
      const open = f.open === i;
      const part = partOf(p);
      const gap = part.pick ? F.partGap(part) : null;
      const chosen = p.mode === 'category' ? Boolean(p.cat) : p.items.length > 0;
      const summary = !p.mode
        ? 'noch leer'
        : !chosen
          ? `${p.mode === 'category' ? 'Ganze Kategorie' : 'Einzelne Gerichte'} · noch nichts gewählt`
          : `${F.partText(part)}${gap ? ` · unvollständig: ${gap}` : ''}`;
      const first = errorOrder(f).find((k) => errs.includes(k));
      return `<h4 class="kpart__h">
          <button type="button" class="kpart__head" data-act="kopen" data-i="${i}" data-focus-key="kopen-${i}" aria-expanded="${open}"${open ? ` aria-controls="kpart-body-${i}"` : ''}${errs.length ? ` aria-describedby="kerr-${i}"` : ''}>
            <span class="kpart__title"><b>Bestandteil ${i + 1}</b><span>${esc(summary)}</span></span>
            ${I('chevron')}
          </button>
        </h4>
        ${errs.length && !open ? `<p class="field__error" id="kerr-${i}">${esc(errs.length === 1 ? f.errors[first] : `${errs.length} Angaben prüfen. ${f.errors[first]}`)}</p>` : ''}
        ${errs.length && open ? `<p class="visually-hidden" id="kerr-${i}">${esc(`${errs.length === 1 ? 'Eine Angabe' : `${errs.length} Angaben`} prüfen.`)}</p>` : ''}`;
    };

    const partBody = (f, p, i) => {
      const pieces = F.piecesOf(f.parts);
      const part = partOf(p);
      const gap = part.pick ? F.partGap(part) : null;
      return `<div class="kpart__body" id="kpart-body-${i}">
          ${gap ? warn(`Unvollständig: ${gap}`, 'Der Bestandteil trifft kein Gericht, die Kombi wirkt deshalb nicht. Neu wählen oder den Bestandteil entfernen.') : ''}
          ${stepper({
            i,
            label: 'Anzahl',
            labelId: `kq-${i}`,
            value: p.qty,
            act: 'kqty',
            keyPrefix: 'kq',
            less: { sr: 'Ein Stück weniger', why: p.qty <= 1 ? MIN_QTY_WHY : null },
            more: { sr: 'Ein Stück mehr', why: pieces >= MAX ? FULL_WHY : null },
          })}
          <p class="panel__hint">Zum Beispiel 2 für „2 Pizzen“; jedes Stück wählt der Gast für sich.</p>
          <div class="sheet__group">
            <p class="kpart__label" id="km-${i}">Was gehört dazu</p>
            <div class="choices choices--2" role="radiogroup"${labelled(f, `km-${i}`, `c${i}-mode`)}>
              ${choice({ i, mode: 'category', icon: 'list', title: 'Ganze Kategorie', sub: 'eine Größe, mit Ausnahmen', on: p.mode === 'category', tab: p.mode !== 'items' })}
              ${choice({ i, mode: 'items', icon: 'book', title: 'Einzelne Gerichte', sub: 'aus der ganzen Karte', on: p.mode === 'items', tab: p.mode === 'items' })}
            </div>
            ${errorText(f, `c${i}-mode`)}
          </div>
          ${p.mode === 'category' ? categoryPart(f, p, i) : p.mode === 'items' ? itemsPart(f, p, i) : ''}
          ${toppingPart(f, p, i)}
          <div class="kpart__acts">
            ${O.btn({ label: 'Bestandteil entfernen', act: 'kdel', data: { i }, key: `kdel-${i}`, icon: 'trash', srLabel: `Bestandteil ${i + 1}` })}
            ${O.btn({ label: 'Fertig', act: 'kopen', data: { i }, key: `kdone-${i}`, srLabel: `Bestandteil ${i + 1} zuklappen` })}
          </div>
        </div>`;
    };

    const partsGroup = (f) => {
      const pieces = F.piecesOf(f.parts);
      const add = O.btn({ label: 'Bestandteil hinzufügen', act: 'kadd', icon: 'plus', why: pieces >= MAX ? FULL_WHY : null });
      // Entfernen ohne Rückfrage, dafür „Rückgängig“ bis zur nächsten Handlung.
      const undo = f.undo
        ? `<div class="note note--info kundo">${I('info')}<div><b>Bestandteil ${f.undo.index + 1} entfernt</b><span>${esc(F.partText(partOf(f.undo.part)) || 'noch leer')}</span></div><div class="note__acts">${O.btn({ label: 'Rückgängig', act: 'kundo', srLabel: `Bestandteil ${f.undo.index + 1} zurückholen` })}</div></div>`
        : '';
      return `<div class="sheet__group">
          <h3 id="c-parts">Bestandteile · ${pieces} von höchstens ${MAX} Stück</h3>
          ${f.parts.length ? `<ol class="kparts" aria-labelledby="c-parts">${f.parts.map((p, i) => `<li class="kpart${partErrors(f, i).length ? ' kpart--error' : ''}">${partHead(f, p, i)}${f.open === i ? partBody(f, p, i) : ''}</li>`).join('')}</ol>` : '<p class="panel__hint">Noch kein Bestandteil.</p>'}
          ${undo}
          ${errorText(f, 'parts')}
          <div>${f.errors.parts ? add.replace('<button ', '<button aria-describedby="err-parts" ') : add}</div>
          <p class="panel__hint">Ein Bestandteil ist eine Wahl, zum Beispiel „eine große Pizza nach Wahl“. Gleiche Teile über die Anzahl zusammenfassen.</p>
        </div>`;
    };

    const stateGroup = (f) => {
      if (!f.id)
        return `<div class="sheet__group">
          <h3 id="c-active">Nach dem Anlegen</h3>
          <div class="chips" role="radiogroup" aria-labelledby="c-active">${radios([
            { label: 'Gleich an', act: 'active', data: { on: 'yes' }, key: 'active-yes', on: f.active },
            { label: 'Erst einmal aus', act: 'active', data: { on: 'no' }, key: 'active-no', on: !f.active },
          ])}</div>
        </div>`;
      const c = combos.find((x) => x.id === f.id);
      return `<div class="sheet__group">
        <h3>Zustand</h3>
        <div class="ostate">
          <p>Die Kombi ist <b>${c.active ? 'an' : 'aus'}</b>.</p>
          ${O.btn({ label: c.active ? 'Ausschalten' : 'Einschalten', act: 'ksheettoggle', key: 'ksheettoggle', why: kwhy() })}
        </div>
        <p class="panel__hint">Wirkt sofort, ohne Speichern.</p>
      </div>`;
    };

    const removeSheet = (f) => {
      const c = combos.find((x) => x.id === f.id);
      return O.sheet({
        title: `${c.name} entfernen?`,
        line: false,
        body: `<ul class="consequences">
            <li>Ab der nächsten Bestellung bekommt die Annahme die Kombi nicht mehr vorgeschlagen.</li>
            <li>Angenommene Bestellungen behalten die Kombi mit Namen und Preis.</li>
            <li>Zurückholen geht nicht; nur neu anlegen.</li>
          </ul>
          ${c.active ? '<p class="panel__hint">Nur für eine Weile? Dann lieber ausschalten.</p>' : ''}`,
        actions: `${kwhy() ? `<p class="blocked">${esc(kwhy())}</p>` : ''}${O.btn({ label: 'Kombi entfernen', act: 'kremoveyes', kind: 'primary', big: true, why: kwhy() })}${c.active ? O.btn({ label: 'Stattdessen ausschalten', act: 'kremoveoff', why: kwhy() }) : ''}`,
      });
    };

    const sheet = () => {
      const f = ui.sheet;
      if (f.remove) return removeSheet(f);
      const parts = formParts(f);
      const r = F.comboRange(parts);
      const price = O.cents(f.price);
      // Während des Sendens gesperrt mit hörbarem Grund; Felder bleiben lesbar, aber nicht änderbar.
      const w = kwhy() ?? (f.busy ? SENDING_WHY : null);
      const saveLabel = f.busy ? 'Wird gespeichert…' : f.unclear ? 'Noch einmal anlegen' : f.id ? 'Speichern' : 'Anlegen';
      const save = O.btn({ label: saveLabel, act: 'ksave', kind: 'primary', big: true, why: w });
      // Was der Server gesagt hat, steht oben im Blatt und bekommt den Fokus; die feste Leiste unten bleibt kurz.
      const firstPartError = errorOrder(f).find((k) => partKey(k));
      const top = [
        f.unclear
          ? `<div class="note note--warning" id="c-unclear" tabindex="-1" data-focus-key="c-unclear">${I('alert')}<div><b>Nicht sicher, ob die Kombi angelegt ist</b><span>${esc(UNCLEAR)}</span></div></div>`
          : '',
        f.realign
          ? `<div class="note note--warning" id="c-realign" tabindex="-1" data-focus-key="c-realign">${I('alert')}<div><b>Nicht sicher, ob die Änderung gespeichert ist</b><span>${esc(f.realign)}</span></div></div>`
          : '',
        f.errors.form
          ? `<div class="note note--error" id="c-form-err" tabindex="-1" data-focus-key="c-form-err">${I('error')}<div><b>Nicht gespeichert</b><span>${esc(f.errors.form)}</span></div>${firstPartError ? `<div class="note__acts">${O.btn({ label: 'Zur Stelle', act: 'kgoto', srLabel: `Bestandteil ${partKey(firstPartError).i + 1}` })}</div>` : ''}</div>`
          : '',
      ].join('');
      return O.sheet({
        title: f.title,
        sub: SAVED_RULE,
        body: `
          ${top}
          ${O.field({ id: 'c-name', bind: 'name', label: 'Name', value: f.name, error: f.errors.name, maxlength: 40, readonly: f.busy, hint: 'Höchstens 40 Zeichen. Der Name steht auf jedem Bon — keine Kundennamen.' })}
          ${O.field({ id: 'c-price', bind: 'price', label: 'Kombipreis in €', value: f.price, inputmode: 'decimal', error: f.errors.price, readonly: f.busy, hint: 'Für alle Bestandteile zusammen. Extras über die inklusiven Beläge hinaus kommen obendrauf.', describedBy: r ? 'c-cardsum' : undefined })}
          ${r ? `<p class="panel__hint" id="c-cardsum">Einzeln laut Karte: ${range(r)}, ohne Extras.</p>` : ''}
          ${priceWarn(F.priceCheck(price, parts), price, ' Speichern geht trotzdem.')}
          ${daysGroup(f)}
          ${typesGroup(f)}
          ${partsGroup(f)}
          ${stateGroup(f)}
          ${f.id ? `<div class="sheet__group">${O.btn({ label: 'Kombi entfernen', act: 'kremoveask', key: 'removeask', icon: 'trash', why: kwhy(), popup: true })}</div>` : ''}`,
        actions: `${w ? `<p class="blocked">${esc(w)}</p>` : f.errors.form ? '<p class="blocked">Nicht gespeichert, Grund oben im Blatt.</p>' : ''}${f.busy ? save.replace('<button ', '<button aria-busy="true" ') : save}`,
      });
    };

    // ---------- Ansagen ----------
    // Eine Ansage je Handlung: die eigene Meldung und, falls er sich geändert hat, der Hinweis zum Kombipreis.
    const priceState = () => {
      const f = ui.sheet;
      if (f?.kind !== 'combo' || f.remove) return '';
      return F.priceCheck(O.cents(f.price), formParts(f))?.kind ?? '';
    };
    let lastPrice = priceState();
    const priceChange = () => {
      const now = priceState();
      if (now === lastPrice) return '';
      const was = lastPrice;
      lastPrice = now;
      if (now === 'never') return 'Hinweis: Nicht günstiger als die Karte. Speichern geht trotzdem.';
      if (now === 'some') return 'Hinweis: Nicht bei jeder Wahl günstiger als die Karte.';
      return was ? 'Hinweis entfällt: Die Kombi ist günstiger als die Karte.' : '';
    };
    const tell = (msg = '') => {
      const text = [msg, priceChange()].filter(Boolean).join(' ');
      if (text) app().say(text);
    };
    // Belag-Hinweis eines Bestandteils als kurzer Satz für die Ansage.
    const toppingHint = (p) => {
      const part = partOf(p);
      const valid = p.toppings.length - F.staleToppings(part).length;
      if (p.incl > 0 && !p.toppings.length) return 'Bitte die Beläge wählen, die inklusive sind.';
      if (p.incl > 0 && valid < p.incl) return `Hinweis: Nur ${valid} von ${p.incl} Belägen gewählt.`;
      if (p.incl === 0 && p.toppings.length) return 'Hinweis: 0 inklusive, es ist nichts gratis.';
      return '';
    };
    // Nach dem Entfernen von Bestandteil `gone` rücken die Fehler der folgenden eine Stelle vor; die des entfernten gehen
    // mit ihm (und kommen mit „Rückgängig“ zurück). `back` macht es umgekehrt.
    const shiftErrors = (errors, gone, back = false) => {
      const out = {};
      for (const [k, v] of Object.entries(errors)) {
        const pk = partKey(k);
        if (!pk) out[k] = v;
        else if (back) out[pk.i >= gone ? `c${pk.i + 1}-${k.slice(`c${pk.i}-`.length)}` : k] = v;
        else if (pk.i !== gone) out[pk.i > gone ? `c${pk.i - 1}-${k.slice(`c${pk.i}-`.length)}` : k] = v;
      }
      if (!Object.keys(out).some(partKey)) delete out.form;
      return out;
    };
    const dropErrors = (f, i, ...what) => {
      for (const k of Object.keys(f.errors)) if (partKey(k)?.i === i && what.includes(partKey(k).what)) delete f.errors[k];
      if (!partErrors(f, i).length) delete f.errors.form;
    };

    // ---------- Handlungen ----------
    const part = (i) => ui.sheet.parts[Number(i)];
    const acts = {
      knew() {
        ui.saved = null;
        openCombo(null, 'knew');
        lastPrice = priceState();
        return 'c-name';
      },
      kedit({ id, focusKey }) {
        ui.saved = null;
        openCombo(id, focusKey);
        lastPrice = priceState();
        return 'sheetclose';
      },
      kreload() {
        ui.comboLoad = 'ready';
        app().toast('Kombis geladen.');
        return 'knew';
      },
      ktoggle({ id, focusKey }) {
        const c = combos.find((x) => x.id === id);
        c.active = !c.active;
        ui.saved = null;
        app().toast(`${c.name} ist jetzt ${c.active ? 'an' : 'aus'}. Gilt ab der nächsten Bestellung.`);
        return focusKey;
      },
      ksheettoggle() {
        const c = combos.find((x) => x.id === ui.sheet.id);
        c.active = !c.active;
        ui.sheet.active = c.active;
        app().toast(`${c.name} ist jetzt ${c.active ? 'an' : 'aus'}. Gilt ab der nächsten Bestellung.`);
        return 'ksheettoggle';
      },
      kadd() {
        const f = ui.sheet;
        f.parts.push(blankPart());
        f.open = f.parts.length - 1;
        f.q = '';
        delete f.errors.parts;
        tell(`Bestandteil ${f.parts.length} hinzugefügt. Jetzt wählen, was dazugehört.`);
        return `kmode-${f.open}-category`;
      },
      // Auf- und Zuklappen sagt der Knopf selbst an (aria-expanded); keine zweite Ansage.
      kopen({ i }) {
        const f = ui.sheet;
        const n = Number(i);
        f.open = f.open === n ? null : n;
        f.q = '';
        return `kopen-${n}`;
      },
      kdel({ i }) {
        const f = ui.sheet;
        const n = Number(i);
        const [gone] = f.parts.splice(n, 1);
        const own = Object.fromEntries(Object.entries(f.errors).filter(([k]) => partKey(k)?.i === n || k === 'form'));
        f.undo = { index: n, part: gone, errors: own };
        f.errors = shiftErrors(f.errors, n);
        f.open = null;
        f.q = '';
        const rest = f.parts.length - n;
        const moved = rest === 0 ? '' : rest === 1 ? ` Bestandteil ${n + 2} heißt jetzt ${n + 1}.` : ` Die folgenden rücken eine Nummer vor.`;
        tell(`Bestandteil ${n + 1} entfernt.${moved} Rückgängig unter den Bestandteilen.`);
        // Die Zeile verschwindet; der Fokus geht auf „Rückgängig“, das bis zur nächsten Handlung bleibt.
        return 'kundo';
      },
      kundo() {
        const f = ui.sheet;
        const { index, part: back, errors } = f.undo;
        f.parts.splice(index, 0, back);
        f.errors = { ...shiftErrors(f.errors, index, true), ...errors };
        f.undo = null;
        f.open = index;
        tell(`Bestandteil ${index + 1} ist zurück.`);
        return `kopen-${index}`;
      },
      // Von der Meldung oben zur Stelle, um die es geht.
      kgoto() {
        const f = ui.sheet;
        const first = errorOrder(f).find((k) => partKey(k));
        f.open = partKey(first).i;
        f.q = '';
        return focusOf(f, first);
      },
      kqty({ i, dir, focusKey }) {
        const p = part(i);
        p.qty = Math.max(1, Math.min(p.qty + Number(dir), MAX - F.piecesOf(ui.sheet.parts) + p.qty));
        tell(`Bestandteil ${Number(i) + 1}: ${p.qty} Stück.`);
        return focusKey;
      },
      kmode({ i, mode, focusKey }) {
        const f = ui.sheet;
        const p = part(i);
        let msg = '';
        if (p.mode !== mode) {
          const kept = mode === 'items' ? p.items.length : p.except.length + (p.cat ? 1 : 0);
          p.mode = mode;
          f.q = '';
          if (kept) msg = 'Die Auswahl von vorhin ist noch da.';
        }
        dropErrors(f, Number(i), 'mode');
        tell(msg);
        return focusKey;
      },
      kcat({ i, cat, focusKey }) {
        const f = ui.sheet;
        const p = part(i);
        if (p.cat !== cat) {
          if (p.cat) {
            p.sizeBy[p.cat] = p.size;
            p.exceptBy[p.cat] = p.except;
          }
          Object.assign(p, { cat, size: p.sizeBy[cat] ?? null, except: p.exceptBy[cat] ?? [] });
          f.q = '';
        }
        dropErrors(f, Number(i), 'cat');
        tell(p.except.length ? `${p.except.length} Ausnahmen von vorhin sind noch da.` : '');
        return focusKey;
      },
      ksize({ i, size, focusKey }) {
        part(i).size = size;
        dropErrors(ui.sheet, Number(i), 'size');
        tell();
        return focusKey;
      },
      kexcept({ i, id, focusKey }) {
        part(i).except.push(id);
        tell(`Nr. ${F.itemById(id).no} ausgenommen.`);
        return focusKey;
      },
      kunexcept({ i, id, focusKey }) {
        const p = part(i);
        p.except = p.except.filter((x) => x !== id);
        tell(`Nr. ${F.itemById(id).no} passt wieder.`);
        return focusKey.startsWith('khit-') ? focusKey : 'c-q';
      },
      kaddpick({ i, id, focusKey }) {
        part(i).items.push({ id, sizes: null });
        dropErrors(ui.sheet, Number(i), 'items');
        tell(`Nr. ${F.itemById(id).no} hinzugefügt, jede Größe.`);
        return focusKey;
      },
      kunpick({ i, id, focusKey }) {
        const f = ui.sheet;
        const p = part(i);
        p.items = p.items.filter((x) => x.id !== id);
        for (const k of [`c${i}-isize-${id}`, `c${i}-item-${id}`]) delete f.errors[k];
        if (!partErrors(f, Number(i)).length) delete f.errors.form;
        tell(`Nr. ${F.itemById(id).no} entfernt.`);
        return focusKey.startsWith('khit-') ? focusKey : 'c-q';
      },
      kisize({ i, id, size, focusKey }) {
        const f = ui.sheet;
        const x = part(i).items.find((y) => y.id === id);
        if (!size) x.sizes = null;
        else {
          const cur = x.sizes ?? [];
          x.sizes = cur.includes(size) ? cur.filter((z) => z !== size) : F.itemSizes(F.itemById(id)).filter((z) => z === size || cur.includes(z));
        }
        for (const k of [`c${i}-isize-${id}`, `c${i}-item-${id}`]) delete f.errors[k];
        if (!partErrors(f, Number(i)).length) delete f.errors.form;
        tell();
        return focusKey;
      },
      ktopcount({ i, dir, focusKey }) {
        const p = part(i);
        p.incl = Math.max(0, Math.min(p.incl + Number(dir), F.MAX_INCLUDED_TOPPINGS));
        if (p.incl === 0 || p.toppings.length) dropErrors(ui.sheet, Number(i), 'tops');
        tell([`Bestandteil ${Number(i) + 1}: ${p.incl} ${p.incl === 1 ? 'Belag' : 'Beläge'} inklusive je Stück.`, toppingHint(p)].filter(Boolean).join(' '));
        return focusKey;
      },
      ktop({ i, t, focusKey }) {
        const p = part(i);
        const stale = F.staleToppings(partOf(p)).includes(t);
        const on = !p.toppings.includes(t);
        p.toppings = on ? [...p.toppings, t] : p.toppings.filter((x) => x !== t);
        dropErrors(ui.sheet, Number(i), 'tops');
        // Gewählt/nicht gewählt sagt der Chip selbst (aria-pressed); angesagt wird nur ein Hinweis, der sich ergibt.
        // Ein abgewählter Name, den es nicht mehr gibt, verschwindet: Dann nennt die Ansage ihn, der Fokus geht auf die
        // Zahl darüber.
        if (stale && !on) {
          tell([`${F.toppingDisplay(t)} abgewählt.`, toppingHint(p)].filter(Boolean).join(' '));
          return `ktopinc-${i}`;
        }
        tell(toppingHint(p));
        return focusKey;
      },
      kremoveask() {
        ui.sheet.remove = true;
        return 'sheetclose';
      },
      kremoveoff() {
        const c = combos.find((x) => x.id === ui.sheet.id);
        c.active = false;
        ui.sheet = null;
        app().toast(`${c.name} ist jetzt aus. Gilt ab der nächsten Bestellung.`);
        return `ktoggle-${c.id}`;
      },
      kremoveyes() {
        const c = combos.find((x) => x.id === ui.sheet.id);
        combos.splice(combos.indexOf(c), 1);
        ui.sheet = null;
        app().toast(`${c.name} entfernt. Die Annahme bekommt sie ab der nächsten Bestellung nicht mehr vorgeschlagen.`);
        return 'knew';
      },
      ksave() {
        const f = ui.sheet;
        if (f.unclear && snapshot(f) !== f.unclear) {
          f.errors = { form: CHANGED_AFTER_UNCLEAR };
          app().say(CHANGED_AFTER_UNCLEAR);
          return 'c-form-err';
        }
        const e = validate(f);
        f.errors = e;
        const order = errorOrder(f);
        if (order.length) {
          const first = order[0];
          const pk = partKey(first);
          if (pk) {
            f.open = pk.i;
            f.q = '';
          }
          app().say(`${order.length === 1 ? 'Eine Angabe fehlt' : `${order.length} Angaben fehlen`}. ${spoken(f, first)}`);
          return focusOf(f, first);
        }
        const next = {
          name: f.name.trim(),
          price: O.cents(f.price),
          days: [...f.days],
          holidays: f.holidays,
          types: [...f.types],
          parts: formParts(f),
        };
        let id = f.id;
        if (id) Object.assign(combos.find((x) => x.id === id), next);
        else {
          id = `k${Date.now()}`;
          combos.push({ id, active: f.active, ...next });
        }
        ui.sheet = null;
        ui.saved = next.name;
        lastPrice = '';
        app().toast(`${next.name} gespeichert. ${SAVED_RULE}`);
        return `kedit-${id}`;
      },
    };

    // Jede Handlung im Blatt beendet „Rückgängig“; während des Sendens ändert nichts das Formular (Grund wird angesagt).
    const FREE_WHILE_BUSY = ['kopen', 'kgoto'];
    for (const [name, fn] of Object.entries(acts)) {
      acts[name] = (data, el) => {
        const f = ui.sheet?.kind === 'combo' ? ui.sheet : null;
        if (f?.busy && !FREE_WHILE_BUSY.includes(name)) {
          app().say(SENDING_WHY);
          return false;
        }
        if (f && name !== 'kdel' && name !== 'kundo') f.undo = null;
        return fn(data, el);
      };
    }

    // ---------- Eingaben ----------
    let hitTimer;
    let priceTimer;
    const listOfSearch = (f) => {
      const p = f.parts[f.open];
      return p?.mode === 'category' ? F.items.filter((x) => x.cat === p.cat) : F.items;
    };
    const onInput = (key, value, input) => {
      const f = ui.sheet;
      f[key] = value;
      if (key === 'q' || key === 'price') {
        // Neu zeichnen ersetzt das Feld; der Cursor bleibt, wo er war.
        const id = key === 'q' ? 'c-q' : 'c-price';
        const at = input.selectionStart;
        app().paint(id);
        document.getElementById(id)?.setSelectionRange(at, at);
      }
      if (key === 'price') {
        clearTimeout(priceTimer);
        priceTimer = setTimeout(() => tell(), 400);
      }
      if (key === 'q') {
        // Ansage erst nach einer Pause, nie mit dem Suchbegriff.
        clearTimeout(hitTimer);
        hitTimer = setTimeout(() => {
          if (ui.sheet?.kind !== 'combo' || !ui.sheet.q.trim()) return;
          const n = F.search(ui.sheet.q, listOfSearch(ui.sheet)).length;
          app().say(n ? `${n} Treffer` : 'Kein Treffer');
        }, 400);
      }
    };

    // Escape im Suchfeld leert zuerst die Suche; erst das nächste Escape schließt das Blatt.
    window.addEventListener(
      'keydown',
      (e) => {
        const f = ui.sheet;
        if (e.key !== 'Escape' || f?.kind !== 'combo' || e.target.id !== 'c-q' || !f.q) return;
        e.preventDefault();
        e.stopPropagation();
        f.q = '';
        app().paint('c-q');
        app().say('Suche geleert.');
      },
      true,
    );
    // Fehler an Name und Preis verschwinden beim Verlassen des Feldes, sobald die Eingabe passt.
    document.addEventListener('focusout', (e) => {
      const f = ui.sheet;
      const id = e.target.id;
      if (f?.kind !== 'combo' || (id !== 'c-name' && id !== 'c-price')) return;
      const key = id === 'c-name' ? 'name' : 'price';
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

    return {
      panel,
      sheet,
      acts,
      onInput,
      // Erster Fokus in Vorführ-Zuständen, die etwas melden, sonst bleibt er auf „Zurück“. Unklarer Ausgang: der Hinweis.
      // Ablehnung des Servers: das betroffene Feld, die Ansage nennt den Bestandteil und den Grund.
      initialFocus: () => {
        const f = ui.sheet;
        if (f?.kind !== 'combo' || f.remove) return null;
        if (f.unclear) return { key: 'c-unclear', say: `Nicht sicher, ob die Kombi angelegt ist. ${UNCLEAR}` };
        if (f.realign) return { key: 'c-realign', say: `Nicht sicher, ob die Änderung gespeichert ist. ${f.realign}` };
        if (!f.errors.form) return null;
        const first = errorOrder(f).find((k) => partKey(k));
        return { key: 'c-form-err', say: `Nicht gespeichert. ${f.errors.form}${first ? ` ${spoken(f, first)} „Zur Stelle“ führt hin.` : ''}` };
      },
    };
  };
})();
