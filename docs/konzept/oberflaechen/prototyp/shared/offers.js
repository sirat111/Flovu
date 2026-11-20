// Erfundene Tagespreis-Angebote für den Prototyp (ADR 0065 Punkt 2, AP-178). Ein Angebot hat Name, Preis je Gericht,
// Geltung (Wochentage), Bestellarten, an/aus und eine Auswahl: ganze Kategorie mit einer Größe und Ausnahmen, oder
// einzelne Gerichte mit „jede Größe“ bzw. bestimmten Größen. Ob ein Angebot wirkt, rechnet im Produkt der Server; hier
// dieselbe Regel in kurz, damit die Seite nichts verspricht, was die Rechnung nicht tut (Angebotspreis nur, wenn er
// unter dem Kartenpreis liegt).
(function () {
  const M = window.fluvoMenu;

  const DAYS = [
    ['mo', 'Mo', 'Montag'],
    ['di', 'Di', 'Dienstag'],
    ['mi', 'Mi', 'Mittwoch'],
    ['do', 'Do', 'Donnerstag'],
    ['fr', 'Fr', 'Freitag'],
    ['sa', 'Sa', 'Samstag'],
    ['so', 'So', 'Sonntag'],
  ];
  const TYPES = [
    ['delivery', 'Lieferung'],
    ['pickup', 'Abholung'],
    ['takeaway', 'Mitnehmen'],
  ];

  // Die gemeinsame Karte reicht für die Beispiele nicht (eine Nudel-Auswahl mit vier Gerichten, Schnitzel). Die
  // Ergänzung gilt nur für diese Seite; Nummern und Preise erfunden.
  const categories = [...M.categories, { id: 'schnitzel', name: 'Schnitzel' }];
  // Extras wie auf der gemeinsamen Karte; aus ihnen wählt der Inhaber die inklusiven Beläge einer Kombi.
  const extrasOf = (catId) => M.items.find((i) => i.cat === catId)?.options ?? [];
  const pizza = (id, no, name, small, large) => ({ id, no, name, cat: 'pizza', variants: [{ name: 'klein', price: small }, { name: 'groß', price: large }], options: extrasOf('pizza'), available: true });
  const one = (id, no, name, cat, price) => ({ id, no, name, cat, variants: [{ name: '', price }], options: extrasOf(cat), available: true });
  const items = [
    ...M.items,
    pizza('o25', '25', 'Pizza Diavolo', 900, 1250),
    pizza('o26', '26', 'Pizza Quattro Formaggi', 950, 1300),
    pizza('o28', '28', 'Pizza Calzone', 950, 1300),
    pizza('o29', '29', 'Pizza Vegetaria', 900, 1200),
    one('o10', '10', 'Tagliatelle Carbonara', 'pasta', 1050),
    one('o11', '11', 'Lasagne al forno', 'pasta', 1090),
    one('o61', '61', 'Schnitzel Wiener Art', 'schnitzel', 1290),
    one('o62', '62', 'Jägerschnitzel', 'schnitzel', 1350),
    one('o63', '63', 'Rahmschnitzel', 'schnitzel', 1350),
    one('o64', '64', 'Kinderschnitzel', 'schnitzel', 790),
    one('o16', '16', 'Cola 1,0 l', 'getraenke', 350),
    one('o17', '17', 'Fanta 1,0 l', 'getraenke', 350),
  ];
  const itemById = (id) => items.find((i) => i.id === id) ?? null;
  const catById = (id) => categories.find((c) => c.id === id) ?? null;
  // Größen gehören der Kategorie (ADR 0054); hier aus den Gerichten abgeleitet, Reihenfolge wie auf der Karte.
  const sizesOf = (catId) => {
    const out = [];
    for (const i of items.filter((x) => x.cat === catId)) for (const v of i.variants) if (v.name && !out.includes(v.name)) out.push(v.name);
    return out;
  };
  const itemSizes = (i) => i.variants.map((v) => v.name).filter(Boolean);
  const byNo = (a, b) => a.no.localeCompare(b.no, 'de-DE', { numeric: true });

  // Auswahl: { kind: 'category', cat, size (null ohne Größen), except: [itemId] } oder
  // { kind: 'items', items: [{ id, sizes: null = jede Größe | [Größe] }] }.
  const offers = [
    { id: 'of1', name: 'Pizzatag', price: 600, days: ['mo'], types: ['delivery', 'pickup', 'takeaway'], active: true, pick: { kind: 'category', cat: 'pizza', size: 'klein', except: ['o26', 'o28'] } },
    { id: 'of2', name: 'Nudeltag', price: 890, days: ['di'], types: ['delivery', 'pickup', 'takeaway'], active: true, pick: { kind: 'items', items: [{ id: 'i7', sizes: null }, { id: 'i8', sizes: null }, { id: 'o10', sizes: null }, { id: 'o11', sizes: null }] } },
    { id: 'of3', name: 'Schnitzeltag', price: 990, days: ['mi'], types: ['pickup', 'takeaway'], active: true, pick: { kind: 'items', items: [{ id: 'o61', sizes: null }, { id: 'o62', sizes: null }, { id: 'o63', sizes: null }] } },
    { id: 'of4', name: 'Familientag', price: 990, days: ['do'], types: ['delivery'], active: false, pick: { kind: 'category', cat: 'pizza', size: 'groß', except: [] } },
    { id: 'of6', name: 'Sonntagspizza', price: 700, days: ['so'], holidays: true, types: ['delivery', 'pickup', 'takeaway'], active: true, pick: { kind: 'category', cat: 'pizza', size: 'klein', except: [] } },
  ];

  // Feiertage, die der Inhaber selbst einträgt (ADR 0065, Variante B): Datum und freiwillige Bezeichnung. An diesen
  // Betriebstagen gelten zusätzlich die Angebote mit „Feiertag“. Prototyp-Uhr: Fr 16.10.2026; im Produkt liefert der
  // Server nur die kommenden Einträge.
  const holidays = [
    { id: 'h1', date: '2026-12-25', label: '1. Weihnachtstag' },
    { id: 'h2', date: '2026-12-26', label: '2. Weihnachtstag' },
    { id: 'h3', date: '2027-01-01', label: null },
  ];
  const WEEKDAY_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const WEEKDAY_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  // Für Vorlesetexte ausgeschrieben: „Freitag, 25.12.2026“.
  const dateSpoken = (iso) => {
    const [y, m, d] = iso.split('-');
    return `${WEEKDAY_LONG[new Date(Date.UTC(Number(y), Number(m) - 1, Number(d))).getUTCDay()]}, ${d}.${m}.${y}`;
  };
  // „Fr 25.12.2026“ — der Wochentag hilft beim Prüfen, ob das Datum stimmt.
  const dateText = (iso) => {
    const [y, m, d] = iso.split('-');
    return `${WEEKDAY_SHORT[new Date(Date.UTC(Number(y), Number(m) - 1, Number(d))).getUTCDay()]} ${d}.${m}.${y}`;
  };

  // Was das Angebot gerade trifft: je Gericht die Größen, für die es gilt.
  const covered = (pick) => {
    if (pick.kind === 'category') {
      if (!catById(pick.cat)) return [];
      const sizes = sizesOf(pick.cat);
      if (sizes.length && !sizes.includes(pick.size)) return [];
      return items
        .filter((i) => i.cat === pick.cat && !pick.except.includes(i.id))
        .map((i) => ({ item: i, sizes: pick.size ? [pick.size] : [''] }))
        .filter((x) => x.item.variants.some((v) => x.sizes.includes(v.name)));
    }
    return pick.items
      .map((p) => ({ item: itemById(p.id), sizes: p.sizes }))
      .filter((x) => x.item)
      .map((x) => ({ item: x.item, sizes: x.sizes ?? x.item.variants.map((v) => v.name) }));
  };

  // Nummern, bei denen der Angebotspreis nicht unter dem Kartenpreis liegt: Dort wirkt das Angebot nicht.
  const notCheaper = (pick, price) => {
    if (price === null) return [];
    return covered(pick)
      .filter(({ item, sizes }) => item.variants.some((v) => sizes.includes(v.name) && v.price <= price))
      .map(({ item }) => item)
      .sort(byNo)
      .map((i) => i.no);
  };

  // Unvollständig: Die Auswahl zeigt auf etwas, das es nicht mehr gibt. Das Angebot wirkt dann für nichts.
  const incomplete = (pick) => {
    if (pick.kind === 'category') {
      const c = catById(pick.cat);
      if (!c) return { title: 'Die Kategorie gibt es nicht mehr', fix: 'Kategorie und Größe lassen sich nicht ändern: Angebot entfernen und neu anlegen.' };
      if (pick.size && !sizesOf(c.id).includes(pick.size))
        return { title: `Die Größe ${pick.size} gibt es in ${c.name} nicht mehr`, fix: 'Kategorie und Größe lassen sich nicht ändern: Angebot entfernen und neu anlegen.' };
      return null;
    }
    if (!pick.items.some((p) => itemById(p.id)))
      return { title: 'Keins der Gerichte steht noch auf der Karte', fix: 'Gerichte hinzufügen oder das Angebot entfernen.' };
    return null;
  };

  const weekText = (days) =>
    days.length === 7 ? 'Jeden Tag' : days.length === 1 ? DAYS.find(([k]) => k === days[0])[2] : DAYS.filter(([k]) => days.includes(k)).map(([, s]) => s).join(', ');
  // „Sonntag, Feiertage“ bzw. „Nur an Feiertagen“; an jedem Tag sind Feiertage ohnehin dabei.
  const daysText = (days, withHolidays = false) => {
    if (!withHolidays || days.length === 7) return weekText(days);
    return days.length === 0 ? 'Nur an Feiertagen' : `${weekText(days)}, Feiertage`;
  };
  const typesText = (types) => {
    if (types.length === 3) return 'Alle Bestellarten';
    const names = TYPES.filter(([k]) => types.includes(k)).map(([, n]) => n);
    return names.length === 1 ? `Nur ${names[0]}` : names.join(' und ');
  };
  const nos = (list) => list.join(', ');
  // Kurzform für Karte und Ansagen: „Pizza · klein · außer Nr. 26, 28“ bzw. „4 Gerichte: Nr. 7, 8, 10, 11“.
  const pickText = (pick) => {
    if (pick.kind === 'category') {
      const c = catById(pick.cat);
      const ex = pick.except.map(itemById).filter(Boolean).sort(byNo).map((i) => i.no);
      return [c?.name ?? 'Kategorie entfernt', pick.size, ex.length ? `außer Nr. ${nos(ex)}` : 'alle Gerichte'].filter(Boolean).join(' · ');
    }
    const list = pick.items.map((p) => ({ item: itemById(p.id), sizes: p.sizes })).filter((x) => x.item);
    list.sort((a, b) => byNo(a.item, b.item));
    const label = list.map((x) => (x.sizes ? `${x.item.no} (${x.sizes.join(', ')})` : x.item.no));
    return `${list.length} ${list.length === 1 ? 'Gericht' : 'Gerichte'}: Nr. ${nos(label)}`;
  };

  // ---------- Kombis (ADR 0065, Nachtrag 2026-11-19; AP-183) ----------
  // Eine Kombi hat Name, Kombipreis für alles, Geltung, Bestellarten, an/aus und Bestandteile. Ein Bestandteil:
  // Anzahl (≥ 1, „2 Pizzen“ = 2), inklusive Beläge je Stück (Zahl ≥ 0 und die Namen der Extras, die als Belag zählen)
  // und die Auswahl in der Form des Tagespreises. Höchstens 20 Stück je Kombi. Belag-Namen speichert der Server in
  // Vergleichsform (zugeschnitten, NFC, klein); angezeigt wird die Schreibweise der Karte.
  const MAX_COMBO_PIECES = 20;
  const MAX_INCLUDED_TOPPINGS = 20;
  const normTopping = (name) => name.trim().normalize('NFC').toLowerCase();
  const pizzaGross = (except = []) => ({ kind: 'category', cat: 'pizza', size: 'groß', except });
  const combos = [
    {
      id: 'k1',
      name: 'Familienkombi',
      price: 2590,
      days: ['fr', 'sa', 'so'],
      holidays: true,
      types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      parts: [
        { qty: 2, incl: 4, toppings: ['extra käse', 'champignons', 'peperoni', 'zwiebeln'], pick: pizzaGross(['o28']) },
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'i53', sizes: null }] } },
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'o16', sizes: null }, { id: 'o17', sizes: null }] } },
      ],
    },
    {
      id: 'k2',
      name: 'Mittagskombi',
      price: 990,
      days: ['mo', 'di', 'mi', 'do', 'fr'],
      types: ['pickup', 'takeaway'],
      active: true,
      parts: [
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'category', cat: 'pasta', size: null, except: [] } },
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'i14', sizes: null }, { id: 'i15', sizes: null }] } },
      ],
    },
    {
      id: 'k3',
      name: 'Döner-Duo',
      price: 1400,
      days: ['mi'],
      types: ['delivery', 'pickup', 'takeaway'],
      active: false,
      parts: [
        { qty: 2, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'i41', sizes: null }, { id: 'i42', sizes: null }] } },
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'i52', sizes: null }] } },
      ],
    },
  ];
  // Kombis mit Hinweisen, nur für den Vorführ-Zustand „Kombis: Warnungen“.
  const comboWarnings = [
    {
      // Die Kategorie „Calzone“ wurde in der Speisekarte entfernt; der zweite Bestandteil trifft nichts mehr.
      id: 'k4',
      name: 'Calzone-Abend',
      price: 1890,
      days: ['sa'],
      types: ['delivery'],
      active: true,
      parts: [
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'i23', sizes: ['groß'] }] } },
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'category', cat: 'calzone', size: null, except: [] } },
      ],
    },
    {
      // Einzeln kosten zwei kleine Pizzen höchstens 19,00 €: Die Kombi ist nie günstiger.
      id: 'k5',
      name: 'Pizza-Duo',
      price: 1990,
      days: ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'],
      types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      parts: [{ qty: 2, incl: 0, toppings: [], pick: { kind: 'category', cat: 'pizza', size: 'klein', except: [] } }],
    },
    {
      // Drei Beläge inklusive, aber nur zwei Namen; „Oliven“ gibt es nach einer Umbenennung bei keinem Gericht mehr.
      id: 'k6',
      name: 'Partykombi',
      price: 3290,
      days: ['fr', 'sa'],
      types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      parts: [
        { qty: 3, incl: 3, toppings: ['extra käse', 'oliven'], pick: pizzaGross() },
        { qty: 1, incl: 0, toppings: [], pick: { kind: 'items', items: [{ id: 'o16', sizes: null }] } },
      ],
    },
  ];

  // Was ein Bestandteil trifft (wie beim Tagespreis) und was er auf der Karte einzeln kostet: billigste und teuerste
  // Wahl je Stück, ohne Extras. `null`, wenn er nichts trifft oder noch keine Auswahl hat.
  const partRange = (part) => {
    if (!part.pick) return null;
    const prices = covered(part.pick).flatMap(({ item, sizes }) => item.variants.filter((v) => sizes.includes(v.name)).map((v) => v.price));
    if (!prices.length) return null;
    return { min: Math.min(...prices) * part.qty, max: Math.max(...prices) * part.qty };
  };
  // Summe der Kartenpreise über alle Bestandteile; `null`, wenn ein Bestandteil nichts trifft.
  const comboRange = (parts) => {
    if (!parts.length) return null;
    const ranges = parts.map(partRange);
    if (ranges.some((r) => r === null)) return null;
    return ranges.reduce((a, r) => ({ min: a.min + r.min, max: a.max + r.max }), { min: 0, max: 0 });
  };
  // Kombipreis gegen die Karte: `never` = nie unter der Summe (die Annahme kann sie nicht wählen), `some` = bei der
  // billigsten Wahl nicht darunter, `null` = immer günstiger oder nicht zu rechnen. Im Produkt sagt es der Server.
  const priceCheck = (price, parts) => {
    const r = comboRange(parts);
    if (!r || price === null) return null;
    if (price >= r.max) return { kind: 'never', range: r };
    if (price >= r.min) return { kind: 'some', range: r };
    return null;
  };
  // Extras der getroffenen Gerichte, je Name einmal, in der Schreibweise der Karte, nach Name sortiert.
  const toppingChoices = (pick) => {
    if (!pick) return [];
    const seen = new Map();
    for (const { item } of covered(pick)) for (const o of item.options ?? []) if (!seen.has(normTopping(o.name))) seen.set(normTopping(o.name), o.name);
    return [...seen.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'de-DE'));
  };
  // Eingetragene Belag-Namen, die bei keinem Gericht des Bestandteils mehr vorkommen (etwa nach Umbenennung).
  const staleToppings = (part) => {
    const keys = new Set(toppingChoices(part.pick).map((c) => c.key));
    return part.toppings.filter((t) => !keys.has(t));
  };
  // Anzeigename eines gespeicherten Belags: Schreibweise der Karte, sonst wie gespeichert.
  const toppingName = (part, key) => toppingChoices(part.pick).find((c) => c.key === key)?.name ?? key;
  // Anzeigename eines gespeicherten Belags aus der ganzen Karte, wo es ihn noch gibt (etwa nach Wechsel der Gerichte);
  // sonst wie gespeichert (nach einer Umbenennung kennt die Karte ihn nicht mehr).
  const toppingDisplay = (key) => {
    for (const i of items) for (const o of i.options ?? []) if (normTopping(o.name) === key) return o.name;
    return key;
  };
  const piecesOf = (parts) => parts.reduce((n, p) => n + p.qty, 0);
  // Unvollständig: Die Auswahl eines Bestandteils zeigt auf etwas, das es nicht mehr gibt, oder trifft kein Gericht.
  // Eine noch leere Auswahl im Blatt ist nicht unvollständig, nur unfertig.
  const partGap = (part) => {
    if (part.pick.kind === 'category' ? !part.pick.cat : !part.pick.items.length) return null;
    if (part.pick.kind === 'category' && !catById(part.pick.cat)) return 'Die Kategorie gibt es nicht mehr';
    return incomplete(part.pick)?.title ?? (covered(part.pick).length ? null : 'Kein Gericht passt mehr');
  };

  // Kurzform eines Bestandteils: „2× Pizza groß außer Nr. 28 (4 Beläge inkl.)“, „Cola 1,0 l oder Fanta 1,0 l“, ab drei
  // Gerichten nur die Nummern: „3 Gerichte: Nr. 23 groß, 23b groß, 28 groß“.
  const pickShort = (pick) => {
    if (pick.kind === 'category') {
      const c = catById(pick.cat);
      const ex = pick.except.map(itemById).filter(Boolean).sort(byNo).map((i) => i.no);
      return [c?.name ?? 'Kategorie entfernt', pick.size, ex.length ? `außer Nr. ${nos(ex)}` : ''].filter(Boolean).join(' ');
    }
    const list = pick.items.map((p) => ({ item: itemById(p.id), sizes: p.sizes })).filter((x) => x.item);
    if (!list.length) return 'kein Gericht';
    if (list.length > 2) return `${list.length} Gerichte: Nr. ${nos(list.sort((x, y) => byNo(x.item, y.item)).map((x) => (x.sizes ? `${x.item.no} ${x.sizes.join('/')}` : x.item.no)))}`;
    return list.map((x) => (x.sizes ? `${x.item.name} ${x.sizes.join('/')}` : x.item.name)).join(' oder ');
  };
  const inclText = (n) => `${n} ${n === 1 ? 'Belag' : 'Beläge'} inkl.`;
  const partText = (part) => `${part.qty > 1 ? `${part.qty}× ` : ''}${pickShort(part.pick)}${part.incl ? ` (${inclText(part.incl)})` : ''}`;
  const comboText = (parts) => parts.map(partText).join(' · ');

  window.fluvoOffers = {
    MAX_COMBO_PIECES,
    MAX_INCLUDED_TOPPINGS,
    combos,
    comboWarnings,
    normTopping,
    partRange,
    comboRange,
    priceCheck,
    toppingChoices,
    staleToppings,
    toppingName,
    toppingDisplay,
    piecesOf,
    partGap,
    pickShort,
    inclText,
    partText,
    comboText,
    DAYS,
    TYPES,
    categories,
    items,
    offers,
    holidays,
    dateText,
    dateSpoken,
    itemById,
    catById,
    sizesOf,
    itemSizes,
    byNo,
    covered,
    notCheaper,
    incomplete,
    daysText,
    typesText,
    pickText,
    search: (q, list = items) => M.search(q, list),
  };
})();
