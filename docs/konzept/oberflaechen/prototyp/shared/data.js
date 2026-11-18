// Gemeinsamer, erfundener Datensatz fuer alle fuenf Varianten der Annahme-Bestelluebersicht.
// Felder folgen den echten Lese-Datenformen (packages/schemas: OrderSchema, OrderItemSchema,
// OrderCustomerDetails, DeliveryZone). flovu kassiert nicht (ADR 0033). Abgeleitete Werte (Alter,
// faellig, naechste Aktion) rechnet nur diese Datei, damit alle Varianten dasselbe zeigen.
// Zustand per URL: ?state=normal|leer|hinweis|offline
(function () {
  const ZONES = {
    z1: {
      id: 'z1',
      name: 'Zone 1',
      delivery_time_minutes: 30,
      delivery_fee_cents: 200,
      min_order_cents: 1500,
    },
    z2: {
      id: 'z2',
      name: 'Zone 2',
      delivery_time_minutes: 45,
      delivery_fee_cents: 300,
      min_order_cents: 2000,
    },
  };

  // Uhrzeiten als Sekunden seit Mitternacht (Tenant-Zeitzone), damit nichts von der echten Uhr abhaengt.
  const t = (h, m, s = 0) => h * 3600 + m * 60 + s;

  const item = (
    quantity,
    item_number,
    item_name_snapshot,
    variant_name_snapshot,
    unit_price_cents,
    options = [],
    note,
  ) => {
    const options_snapshot = options.map(([name, surcharge_cents]) => ({ name, surcharge_cents }));
    const line_total_cents =
      quantity * (unit_price_cents + options_snapshot.reduce((a, o) => a + o.surcharge_cents, 0));
    return {
      quantity,
      item_number,
      item_name_snapshot,
      variant_name_snapshot,
      unit_price_cents,
      options_snapshot,
      line_total_cents,
      note,
    };
  };

  const OPEN_ORDERS = [
    {
      order_number: '0418',
      order_type: 'delivery',
      status: 'received',
      channel: 'voice',
      acknowledged: false,
      is_preorder: false,
      created_at: t(19, 41, 0),
      delivery_zone_id: 'z1',
      items: [
        item(1, '23a', 'Pizza Salami', 'groß', 1150, [['Extra Käse', 150]]),
        item(1, '41', 'Döner Teller', null, 990, [], 'ohne Zwiebeln'),
        item(1, '52', 'Pommes', null, 350),
      ],
      customer: {
        contact_name: 'Testkunde A',
        contact_phone: '+49 30 23125 017',
        street: 'Musterstraße',
        house_number: '12',
        postal_code: '99901',
        floor: '2. OG',
        note: null,
      },
    },
    {
      order_number: '0417',
      order_type: 'pickup',
      status: 'received',
      channel: 'voice',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 36, 10),
      items: [item(2, '23', 'Pizza Margherita', 'klein', 750)],
      customer: { contact_name: 'Testkundin B', contact_phone: '+49 30 23125 022', note: null },
    },
    {
      order_number: '0416',
      order_type: 'takeaway',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 33, 40),
      items: [item(1, '44', 'Lahmacun', null, 550), item(1, '14', 'Ayran', null, 200)],
      customer: null,
    },
    {
      order_number: '0415',
      order_type: 'delivery',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 28, 5),
      delivery_zone_id: 'z2',
      items: [
        item(1, '7', 'Spaghetti Bolognese', null, 950),
        item(1, '23b', 'Pizza Funghi', 'groß', 1100),
        // Tagespreis (ADR 0065): eingefroren mit Angebotsname und Kartenpreis; der Einzelpreis ist der Angebotspreis.
        { ...item(1, '24', 'Pizza Tonno', 'klein', 700), offer: { name: 'Pizzatag', list_price_cents: 900 } },
      ],
      customer: {
        contact_name: 'Testkunde C',
        contact_phone: '+49 30 23125 031',
        street: 'Beispielweg',
        house_number: '3',
        postal_code: '99902',
        floor: null,
        note: null,
      },
    },
    {
      order_number: '0414',
      order_type: 'delivery',
      status: 'received',
      channel: 'voice',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 20, 30),
      delivery_zone_id: 'z1',
      items: [
        item(1, '41', 'Döner Teller', null, 990),
        item(1, '52', 'Pommes', null, 350),
        item(1, '14', 'Ayran', null, 200),
      ],
      customer: {
        contact_name: 'Testkundin E',
        contact_phone: '+49 30 23125 058',
        street: 'Probeallee',
        house_number: '27',
        postal_code: '99901',
        floor: 'EG links',
        note: null,
      },
    },
    {
      order_number: '0413',
      order_type: 'pickup',
      status: 'received',
      channel: 'voice',
      acknowledged: true,
      is_preorder: true,
      requested_at: t(20, 7), // heute, 25 Min nach der Prototyp-Uhr (FA-05-T19)
      requested_day: 0,
      created_at: t(18, 50, 0),
      items: [
        item(1, '23a', 'Pizza Salami', 'klein', 850),
        item(1, '23', 'Pizza Margherita', 'klein', 750),
      ],
      customer: { contact_name: 'Testkunde F', contact_phone: '+49 30 23125 063', note: null },
    },
    {
      order_number: '0412',
      order_type: 'delivery',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 5, 0),
      delivery_zone_id: 'z1',
      items: [item(3, '23', 'Pizza Margherita', 'groß', 1050)],
      customer: {
        contact_name: 'Testkunde D',
        contact_phone: '+49 30 23125 044',
        street: 'Probestraße',
        house_number: '8',
        postal_code: '99901',
        floor: null,
        note: 'Klingel defekt, bitte anrufen',
      },
    },
    {
      // Von Hand ohne Straße und Hausnummer angelegt; die PLZ bleibt Pflicht, Zone und Summe stehen.
      order_number: '0428',
      order_type: 'delivery',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 38, 0),
      delivery_zone_id: 'z1',
      items: [item(1, '23a', 'Pizza Salami', 'groß', 1150), item(1, '52', 'Pommes', null, 350)],
      customer: {
        contact_name: 'Testkundin Q',
        contact_phone: '+49 30 23125 095',
        street: null,
        house_number: null,
        postal_code: '99901',
        floor: null,
        note: null,
      },
    },
  ];

  // Weitere Lücken (Zustand `adresseluecken`): Straße ohne Hausnummer; und nichts Anzeigbares, weil die
  // PLZ keinen Ortsteil hat. Die Liste sagt dann „ohne Adresse“, nur das Detail nennt die PLZ.
  const GAP_ORDERS = [
    {
      order_number: '0429',
      order_type: 'delivery',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 35, 0),
      delivery_zone_id: 'z2',
      items: [item(2, '23', 'Pizza Margherita', 'groß', 1050)],
      customer: {
        contact_name: 'Testkunde R',
        contact_phone: '+49 30 23125 096',
        street: 'Probeweg',
        house_number: null,
        postal_code: '99902',
        floor: '1. OG',
        note: null,
      },
    },
    {
      order_number: '0430',
      order_type: 'delivery',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: false,
      created_at: t(19, 0, 0),
      delivery_zone_id: 'z1',
      items: [item(1, '41', 'Döner Teller', null, 990), item(2, '52', 'Pommes', null, 350)],
      customer: {
        contact_name: null,
        contact_phone: '+49 30 23125 097',
        street: null,
        house_number: null,
        postal_code: '99904',
        floor: null,
        note: null,
      },
    },
  ];

  // Vorbestellung für heute, noch nicht im 30-Minuten-Fenster. Gehört zu den offenen Bestellungen des Tages.
  OPEN_ORDERS.push({
    order_number: '0400',
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: true,
    requested_at: t(21, 0),
    requested_day: 0,
    created_at: t(16, 40, 0),
    delivery_zone_id: 'z1',
    items: [item(2, '23', 'Pizza Margherita', 'groß', 1050), item(2, '14', 'Ayran', null, 200)],
    customer: {
      contact_name: 'Testkunde U',
      contact_phone: '+49 30 23125 094',
      street: 'Probeallee',
      house_number: '8',
      postal_code: '99901',
      note: null,
    },
  });

  // Vorbestellungen für spätere Tage (FA-05-T20): zählen nicht zum heutigen Tag, deshalb außerhalb von
  // `open`. Die Übersicht holt sie sich dazu (fluvoApp.start mit withLater), „Heute“ und Abschluss nicht.
  const LATER_PREORDERS = [
    {
      order_number: '0399',
      order_type: 'delivery',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: true,
      requested_at: t(19, 0),
      requested_day: 1,
      created_at: t(17, 40, 0),
      delivery_zone_id: 'z1',
      items: [item(3, '23a', 'Pizza Salami', 'groß', 1150), item(1, '52', 'Pommes', null, 350)],
      customer: {
        contact_name: 'Testkundin V',
        contact_phone: '+49 30 23125 096',
        street: 'Musterstraße',
        house_number: '31',
        postal_code: '99901',
        floor: '1. OG',
        note: null,
      },
    },
    {
      order_number: '0398',
      order_type: 'pickup',
      status: 'received',
      channel: 'manual',
      acknowledged: true,
      is_preorder: true,
      requested_at: t(12, 30),
      requested_day: 4,
      created_at: t(17, 25, 0),
      items: [item(1, '41', 'Döner Teller', null, 990)],
      customer: { contact_name: 'Testkunde W', contact_phone: '+49 30 23125 098', note: null },
    },
  ];

  // Stoßzeit (Zustand `stoss`): neun weitere offene Bestellungen, damit 18 offen sind. Prüft, ob die
  // Übersicht bei vollen Spalten lesbar bleibt. Gleiche erfundene Testdaten-Regeln wie oben.
  const RUSH_ORDERS = [
    [
      '0419',
      'delivery',
      'voice',
      false,
      t(19, 41, 50),
      'z2',
      [item(2, '23', 'Pizza Margherita', 'groß', 1050)],
      'Testkundin G',
      '071',
      'Beispielweg',
      '9',
    ],
    [
      '0420',
      'pickup',
      'voice',
      true,
      t(19, 39, 0),
      null,
      [item(1, '41', 'Döner Teller', null, 990)],
      'Testkunde H',
      '072',
    ],
    [
      '0421',
      'delivery',
      'manual',
      true,
      t(19, 10, 0),
      'z1',
      [
        item(1, '7', 'Spaghetti Bolognese', null, 950),
        item(1, '52', 'Pommes', null, 350),
        item(1, '14', 'Ayran', null, 200),
      ],
      'Testkunde I',
      '073',
      'Musterstraße',
      '40',
    ],
    [
      '0422',
      'takeaway',
      'manual',
      true,
      t(19, 40, 30),
      null,
      [item(2, '44', 'Lahmacun', null, 550)],
      null,
    ],
    [
      '0423',
      'delivery',
      'voice',
      true,
      t(19, 33, 0),
      'z1',
      [
        item(1, '23b', 'Pizza Funghi', 'klein', 800),
        item(1, '23', 'Pizza Margherita', 'klein', 750),
      ],
      'Testkundin J',
      '074',
      'Probeallee',
      '3',
    ],
    [
      '0424',
      'pickup',
      'manual',
      true,
      t(19, 37, 20),
      null,
      [item(3, '52', 'Pommes', null, 350)],
      'Testkunde K',
      '075',
    ],
    [
      '0425',
      'delivery',
      'voice',
      true,
      t(19, 25, 0),
      'z2',
      [item(2, '41', 'Döner Teller', null, 990, [], 'scharf')],
      'Testkunde L',
      '076',
      'Beispielweg',
      '21',
    ],
    [
      '0426',
      'takeaway',
      'manual',
      true,
      t(19, 41, 10),
      null,
      [item(1, '23a', 'Pizza Salami', 'klein', 850)],
      'Testkundin M',
      null,
    ],
    [
      '0427',
      'delivery',
      'manual',
      true,
      t(19, 36, 0),
      'z1',
      [item(1, '23a', 'Pizza Salami', 'groß', 1150), item(1, '23b', 'Pizza Funghi', 'groß', 1100)],
      'Testkunde N',
      '077',
      'Probestraße',
      '15',
    ],
  ].map(
    ([
      order_number,
      order_type,
      channel,
      acknowledged,
      created_at,
      delivery_zone_id,
      items,
      name,
      phone,
      street,
      house_number,
    ]) => ({
      order_number,
      order_type,
      status: 'received',
      channel,
      acknowledged,
      is_preorder: false,
      created_at,
      ...(delivery_zone_id ? { delivery_zone_id } : {}),
      items,
      customer:
        name || phone
          ? {
              contact_name: name,
              contact_phone: phone ? `+49 30 23125 ${phone}` : null,
              ...(street
                ? {
                    street,
                    house_number,
                    postal_code: delivery_zone_id === 'z2' ? '99902' : '99901',
                    // Die Annahme schickt den Zonennamen als Ortsteil (ADR 0053).
                    city_district: delivery_zone_id === 'z2' ? 'Musterdorf' : 'Beispielstadt/Mitte',
                    floor: null,
                  }
                : {}),
              note: null,
            }
          : null,
    }),
  );

  // Erledigt heute (Endzustaende). Nur das, was die Uebersicht braucht.
  // Erledigt heute (Endzustände), vollständig wie die offenen, damit „Heute“ (AP-044) jede Bestellung mit
  // Kunde, Positionen und Verlauf zeigen kann. ended_at: Zeit des Endes; reason: Grund als Wort.
  const done = (order_number, order_type, status, channel, created_at, ended_at, items, customer, extra = {}) => ({
    order_number,
    order_type,
    status,
    channel,
    acknowledged: true,
    is_preorder: false,
    created_at,
    ended_at,
    items,
    customer,
    ...extra,
  });
  const addr = (contact_name, phone, street, house_number, postal_code) => ({
    contact_name,
    contact_phone: `+49 30 23125 ${phone}`,
    street,
    house_number,
    postal_code,
    floor: null,
    note: null,
  });
  const counter = (contact_name, phone) => ({
    contact_name,
    contact_phone: phone ? `+49 30 23125 ${phone}` : null,
    note: null,
  });
  const DONE_ORDERS = [
    done('0411', 'pickup', 'handed_over', 'voice', t(19, 5), t(19, 31),
      [item(1, '23a', 'Pizza Salami', 'groß', 1150), item(1, '52', 'Pommes', null, 350), item(1, '14', 'Ayran', null, 200)],
      counter('Testkunde G', '071')),
    done('0410', 'delivery', 'delivered', 'voice', t(18, 58), t(19, 26),
      [item(1, '41', 'Döner Teller', null, 990), item(1, '52', 'Pommes', null, 350), item(2, '14', 'Ayran', null, 200)],
      addr('Testkundin H', '074', 'Musterstraße', '4', '99901'), { delivery_zone_id: 'z1' }),
    done('0409', 'delivery', 'cancelled', 'manual', t(18, 52), t(19, 10),
      [item(1, '23', 'Pizza Margherita', 'groß', 1050), item(1, '14', 'Ayran', null, 200)],
      addr('Testkunde I', '079', 'Probestraße', '2', '99901'),
      { delivery_zone_id: 'z1', reason: 'Fehleingabe oder doppelt angelegt' }),
    done('0408', 'takeaway', 'handed_over', 'manual', t(18, 50), t(19, 2),
      [item(1, '23', 'Pizza Margherita', 'klein', 750)], null),
    done('0407', 'delivery', 'delivered', 'voice', t(18, 20), t(18, 55),
      [item(1, '23b', 'Pizza Funghi', 'groß', 1100), item(1, '7', 'Spaghetti Bolognese', null, 950), item(1, '52', 'Pommes', null, 350)],
      addr('Testkundin K', '081', 'Beispielweg', '9', '99902'), { delivery_zone_id: 'z2' }),
    done('0406', 'delivery', 'delivered', 'manual', t(18, 10), t(18, 41),
      [item(1, '23a', 'Pizza Salami', 'groß', 1150), item(1, '41', 'Döner Teller', null, 990)],
      addr('Testkunde L', '083', 'Probeallee', '3', '99901'),
      { delivery_zone_id: 'z1', amended: true, address_completed_at: t(18, 20) }),
    done('0405', 'pickup', 'ended_unpaid', 'voice', t(17, 55), t(18, 30),
      [item(1, '23', 'Pizza Margherita', 'klein', 750), item(1, '14', 'Ayran', null, 200)],
      counter('Testkunde M', '082'), { reason: 'Nicht abgeholt' }),
    done('0404', 'delivery', 'delivered', 'voice', t(17, 50), t(18, 22),
      [item(2, '44', 'Lahmacun', null, 550), item(1, '52', 'Pommes', null, 350), item(1, '14', 'Ayran', null, 200)],
      addr('Testkundin N', '086', 'Musterstraße', '20', '99901'), { delivery_zone_id: 'z1' }),
    done('0403', 'takeaway', 'handed_over', 'manual', t(17, 52), t(18, 5),
      [item(1, '41', 'Döner Teller', null, 990)], null),
    done('0402', 'delivery', 'delivered', 'manual', t(17, 20), t(17, 58),
      [item(2, '23', 'Pizza Margherita', 'groß', 1050)],
      addr('Testkunde O', '088', null, null, '99902'), { delivery_zone_id: 'z2' }),
    done('0401', 'delivery', 'delivered', 'voice', t(17, 5), t(17, 40),
      [item(1, '23a', 'Pizza Salami', 'klein', 850), item(1, '23b', 'Pizza Funghi', 'klein', 800), item(1, '52', 'Pommes', null, 350)],
      addr('Testkundin P', '091', 'Probestraße', '11', '99901'), { delivery_zone_id: 'z1' }),
  ];

  const ACK_DEADLINE_SECONDS = 120; // ADR 0010: 2 Minuten bis zum Zwangsdruck

  const TYPE_LABEL = { delivery: 'Lieferung', pickup: 'Abholung', takeaway: 'Mitnehmen' };
  // Erfundene Zonennamen wie in menu.js; auf der geteilten PLZ 99901 nennt die Liste die Zone der Bestellung.
  const PLACE_NAME = { 99901: 'Beispielstadt/Mitte', 99902: 'Musterdorf', 99903: 'Probehausen' };
  const STATUS_LABEL = {
    received: 'offen',
    delivered: 'Geliefert',
    handed_over: 'Übergeben',
    ended_unpaid: 'Nicht abgeholt oder nicht zugestellt',
    cancelled: 'Storniert',
  };
  const CHANNEL_LABEL = { voice: 'KI', manual: 'Von Hand' };

  const euro = (cents) =>
    (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const clock = (sec) =>
    `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`; // taste-skill-ignore: Uhrzeit
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; // taste-skill-ignore: Uhrzeit

  // Zugesagte Zeit (Sirat 2026-10-18): Lieferung nach der Zone, Abholung/Mitnehmen nach dem
  // Abhol-Zeitwert; die Annahme kann sie in der Jetzt-Leiste im Raster umstellen (minutesOverride).
  const PICKUP_MINUTES = 20; // Abhol-Zeitwert des Restaurants (erfunden)
  const RASTER = { delivery: [15, 120], counter: [10, 60] }; // Schrittweite, Obergrenze (FA-05 Standard)
  const minutesLabel = (m) =>
    m < 60
      ? `${m} Min`
      : m % 60 === 0
        ? `${m / 60} Std`
        : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} Std`; // taste-skill-ignore: Dauer

  // Kalender der Prototyp-Uhr: Der Prototyp spielt am Fr 16.10.2026.
  const BUSINESS_DAY = Date.UTC(2026, 9, 16);
  const WEEKDAY_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const WEEKDAY_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const dayLabels = (offset) => {
    if (offset === 0) return { short: 'heute', long: 'heute' };
    const d = new Date(BUSINESS_DAY + offset * 86400000);
    const date = `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
    return {
      short: `${WEEKDAY_SHORT[d.getUTCDay()]} ${date}`,
      long: `${WEEKDAY_LONG[d.getUTCDay()]}, ${date}`,
    };
  };
  const PREORDER_HIGHLIGHT_MINUTES = 30; // tenants.preorder_highlight_minutes, Standard (FA-05)

  function deriveOrder(o, now, { online, printedUnacked, minutesOverride }) {
    const subtotal_cents = o.items.reduce((a, i) => a + i.line_total_cents, 0);
    const zone = o.delivery_zone_id ? ZONES[o.delivery_zone_id] : null;
    const delivery_fee_cents = zone ? zone.delivery_fee_cents : null;
    const total_cents = subtotal_cents + (delivery_fee_cents ?? 0);
    const ageMin = Math.floor((now - o.created_at) / 60);
    const promisedMin = minutesOverride ?? (zone ? zone.delivery_time_minutes : PICKUP_MINUTES);
    // Vorbestellung: Die Zeit ist die Wunschzeit, keine Dauer und keine Zeitknöpfe (FA-05 1c).
    const requestedAt = o.is_preorder ? (o.requested_at ?? null) : null;
    const requestedDay = o.requested_day ?? 0;
    const isLater = requestedAt !== null && requestedDay > 0;
    const promisedAt = requestedAt ?? o.created_at + promisedMin * 60;
    const [step, max] = zone ? RASTER.delivery : RASTER.counter;
    const timeOptions = [];
    if (requestedAt === null)
      for (let m = step; m <= max; m += step)
        timeOptions.push({ min: m, label: clock(o.created_at + m * 60), minLabel: minutesLabel(m) });
    const dueAt = isLater ? null : (requestedAt ?? (zone ? promisedAt : null));
    const overdueMin = dueAt !== null && now > dueAt ? Math.floor((now - dueAt) / 60) : 0;
    const dueInMin = dueAt !== null && now <= dueAt ? Math.ceil((dueAt - now) / 60) : null;
    // Heute fällige Vorbestellung: im Fenster vor der Wunschzeit hervorgehoben (FA-05-T19).
    const soonMin =
      requestedAt !== null && !isLater && dueInMin !== null && dueInMin <= PREORDER_HIGHLIGHT_MINUTES
        ? dueInMin
        : null;
    const needsAck = o.channel === 'voice' && !o.acknowledged;
    const ackSecondsLeft = needsAck
      ? Math.max(0, ACK_DEADLINE_SECONDS - (now - o.created_at))
      : null;
    const printedWithoutAck = needsAck && printedUnacked;

    let next;
    if (needsAck)
      next = {
        key: 'acknowledge',
        label: printedWithoutAck ? 'Nachträglich quittieren' : 'Quittieren',
      };
    else if (o.order_type === 'delivery') next = { key: 'deliver', label: 'Geliefert' };
    // Abholung und Mitnehmen enden mit der Übergabe, ohne Geld: bezahlt wird an der Kasse des
    // Restaurants (ADR 0033).
    else next = { key: 'handover', label: o.order_type === 'pickup' ? 'Abgeholt' : 'Übergeben' };

    const secondary = [
      { key: 'amend', label: 'Ändern' },
      { key: 'cancel', label: 'Stornieren' },
    ];
    // Ende ohne Übergabe (ended_unpaid, K3): Abholung und Mitnehmen „nie abgeholt“, eine Lieferung, die
    // zurückkommt, „nicht zugestellt“ (K3-T7). Kein Storno.
    secondary.splice(1, 0, {
      key: 'unpaid',
      label: o.order_type === 'delivery' ? 'Nicht zugestellt' : 'Nie abgeholt',
    });

    let blocked = null;
    if (!online) blocked = 'Offline: auf dem Bon abhaken und nach der Rückkehr hier nachtragen.';

    const c = o.customer;
    // Straße und Hausnummer sind beim Anlegen weich: Anzeigen nennen nur, was da ist. Die Kennzeichnung
    // gilt nur offen und sperrt nichts; eine beendete Bestellung heißt neutral „Adresse unvollständig“.
    const streetLine = [c?.street, c?.house_number].filter(Boolean).join(' ');
    const addressGap = o.order_type === 'delivery' && !(c?.street && c?.house_number);
    const addressPending = addressGap && o.status === 'received';
    if (addressPending) secondary.unshift({ key: 'address', label: 'Adresse nachtragen' });
    // Liste: Ort, nie die PLZ. Detail: ohne Ortsteil die PLZ.
    const placeName = c?.postal_code ? (PLACE_NAME[c.postal_code] ?? null) : null;
    const placeLabel = c?.postal_code ? (placeName ?? c.postal_code) : null;
    const addressLine2 = placeLabel ? [placeLabel, c.floor].filter(Boolean).join(' · ') : null;
    const addressFull = [streetLine, placeName].filter(Boolean).join(', ') || null;
    return {
      ...o,
      typeLabel: TYPE_LABEL[o.order_type],
      channelLabel: CHANNEL_LABEL[o.channel],
      statusLabel: STATUS_LABEL[o.status],
      createdLabel: clock(o.created_at),
      ageMin,
      zone,
      dueAt,
      dueLabel: requestedAt !== null ? clock(requestedAt) : dueAt !== null ? clock(dueAt) : null,
      isLater,
      dueDayLabel: dayLabels(requestedDay).short,
      dueDayLong: dayLabels(requestedDay).long,
      requestedDay,
      soonMin,
      highlight: soonMin !== null,
      promisedMin,
      promisedLabel: clock(promisedAt),
      promisedMinLabel: minutesLabel(promisedMin),
      timeOptions,
      dueInMin,
      overdueMin,
      needsAck,
      ackSecondsLeft,
      ackLeftLabel: ackSecondsLeft !== null ? mmss(ackSecondsLeft) : null,
      printedWithoutAck,
      subtotal_cents,
      delivery_fee_cents,
      total_cents,
      totalLabel: euro(total_cents),
      feeLabel: delivery_fee_cents !== null ? euro(delivery_fee_cents) : null,
      itemCount: o.items.reduce((a, i) => a + i.quantity, 0),
      items: o.items.map((i) => ({
        ...i,
        lineLabel: euro(i.line_total_cents),
        optionsLabel: i.options_snapshot.map((x) => `+ ${x.name}`).join(', '),
        // Beide Beträge sind Stückpreise; eine Ersparnis rechnet niemand vor.
        offerLabel: i.offer
          ? `Angebot ${i.offer.name} · je ${euro(i.unit_price_cents)} statt ${euro(i.offer.list_price_cents)}`
          : '',
      })),
      name: c?.contact_name ?? null,
      phone: c?.contact_phone ?? null,
      address: streetLine || null,
      addressLine2,
      addressDetail: [streetLine, addressLine2].filter(Boolean).join(', ') || null,
      placeLabel,
      // Ganze Adresse mit Ort, damit man die Richtung sieht (Sirat 2026-10-18). Die Suche liest nur diese
      // Zeile, nie den Platzhalter in addressLabel.
      addressFull,
      addressLabel: addressFull ?? (o.order_type === 'delivery' ? 'ohne Adresse' : null),
      addressGap,
      addressPending,
      note: c?.note ?? null,
      next,
      secondary,
      blocked,
    };
  }

  // Verlauf (AP-044): wie order_events es liefern würde, mit Namen statt IDs (Backend fehlt: Lese-Route
  // für den Verlauf). Wer von Hand handelt, ist erfunden (Jana bzw. Mehmet je nach Nummer).
  const END_TEXT = {
    delivered: 'Geliefert',
    handed_over: 'Übergeben',
    cancelled: 'Storniert',
    ended_unpaid: 'Beendet ohne Übergabe',
  };
  function historyOf(o, now) {
    const who = Number(o.order_number) % 2 ? 'Jana' : 'Mehmet';
    const h = [
      {
        at: o.created_at,
        text: o.channel === 'voice' ? 'Eingegangen über die KI' : `Von Hand angelegt · ${who}`,
      },
    ];
    if (o.channel === 'voice' && o.acknowledged)
      h.push({ at: o.created_at + 60, text: `Quittiert, Bon gedruckt · ${who}` });
    if (o.channel === 'manual') h.push({ at: o.created_at, text: 'Bon gedruckt' });
    if (o.amended) h.push({ at: null, text: `Geändert, Fassung 2 · ${who}` });
    // Nur die Tatsache, nie der Wert: die Adresse gehört nicht ins Protokoll (Regel 8).
    if (o.address_completed_at)
      h.push({ at: o.address_completed_at, text: `Adresse nachgetragen · ${who}` });
    if (o.status !== 'received')
      h.push({
        at: o.ended_at ?? now,
        text: `${END_TEXT[o.status]}${o.reason ? ` (${o.reason})` : ''} · ${who}`,
      });
    return h.map((x) => ({ ...x, atLabel: x.at === null ? '' : clock(x.at) }));
  }

  // Dringlichkeit: unquittiert zuerst, dann ueberfaellig, dann nach Faelligkeit bzw. Eingang (+20 Min).
  const urgency = (o) => (o.needsAck ? 0 : o.overdueMin > 0 ? 1 : 2);
  const sortKey = (o) => (o.dueAt !== null ? o.dueAt : o.created_at + 20 * 60);

  // `ov` spielt Klicks im Prototyp nach: quittierte Nummern und beendete Bestellungen (Nummer → Status).
  function getView(state, ov = { acked: [], ended: {} }) {
    // „nachtragen“ ist „zurueck“ mit offenem Blatt „Wann übergeben?“ nach dem Ausfall (Vorführ-Zustand der
    // Übersicht); das Nachtragen der Adresse heißt `adressenachtrag` und läuft auf den normalen Daten.
    const asked = state === 'nachtragen' ? 'zurueck' : state;
    const s = [
      'normal',
      'leer',
      'hinweis',
      'offline',
      'stoss',
      'zurueck',
      'vortag',
      'adresseluecken',
      'vorbestellung',
      'vorbestellungspaeter',
    ].includes(asked)
      ? asked
      : 'normal';
    const empty = s === 'leer';
    const online = s !== 'offline';
    // Wieder verbunden (AP-045): Ausfall von 19:41 bis 20:12, jetzt ist es 20:12.
    const back = s === 'zurueck';
    const OUTAGE = { from: t(19, 41), to: t(20, 12) };
    const now = empty ? t(17, 5, 0) : back ? OUTAGE.to : t(19, 42, 20);
    const printedUnacked = s === 'hinweis';

    let source = empty
      ? []
      : s === 'stoss'
        ? [...OPEN_ORDERS, ...RUSH_ORDERS]
        : s === 'adresseluecken'
          ? [...OPEN_ORDERS, ...GAP_ORDERS]
          : OPEN_ORDERS;
    if (printedUnacked)
      source = source.map((o) =>
        o.order_number === '0418' ? { ...o, created_at: t(19, 39, 30) } : o,
      );
    // Vorführung Jetzt-Leiste: nichts wartet aufs Quittieren, die Vorbestellung ist das Dringendste.
    if (s === 'vorbestellung') source = source.map((o) => ({ ...o, acknowledged: true }));
    if (s === 'vorbestellungspaeter') source = source.filter((o) => !o.is_preorder);
    source = source.map((o) =>
      ov.acked.includes(o.order_number) ? { ...o, acknowledged: true } : o,
    );
    // 0418 wurde kurz vor dem Ausfall quittiert; der Bon konnte nicht drucken und kommt jetzt nach (ADR 0013).
    if (back)
      source = source.map((o) =>
        o.order_number === '0418' ? { ...o, acknowledged: true, reprint: true } : o,
      );
    source = source.map((o) => {
      const a = ov.amended?.[o.order_number];
      if (!a) return o;
      const items = a.items.map((i) =>
        item(i.quantity, i.item_number, i.name, i.variant, i.unit_price_cents, i.options, i.note),
      );
      return {
        ...o,
        order_type: a.order_type,
        items,
        amended: true,
        ...(a.order_type === 'delivery' ? { delivery_zone_id: a.zone_id ?? o.delivery_zone_id } : {}),
        ...(a.order_type !== 'delivery' ? { delivery_zone_id: undefined } : {}),
        customer: a.customer ? { ...o.customer, ...a.customer } : o.customer,
      };
    });
    // Adresse nachgetragen: Straße und Hausnummer zusammen; PLZ und Ort bleiben, ein leeres Stockwerk
    // lässt ein vorhandenes stehen.
    source = source.map((o) => {
      const a = ov.completed?.[o.order_number];
      if (!a) return o;
      return {
        ...o,
        address_completed_at: now,
        customer: {
          ...o.customer,
          street: a.street,
          house_number: a.house,
          ...(a.floor ? { floor: a.floor } : {}),
        },
      };
    });

    const derived = source.map((o) =>
      deriveOrder(o, now, {
        online,
        printedUnacked,
        minutesOverride: ov.minutes?.[o.order_number],
      }),
    );
    const open = derived
      .filter((o) => !ov.ended[o.order_number] && !(s === 'vorbestellung' && o.overdueMin > 0))
      .sort((a, b) => urgency(a) - urgency(b) || sortKey(a) - sortKey(b));
    const later = (empty ? [] : LATER_PREORDERS)
      .filter((o) => !ov.ended[o.order_number])
      .map((o) => deriveOrder(o, now, { online, printedUnacked: false }))
      .sort((a, b) => a.requestedDay - b.requestedDay || a.requested_at - b.requested_at);
    const justEnded = derived
      .filter((o) => ov.ended[o.order_number])
      .map((o) => ({
        ...o,
        status: ov.ended[o.order_number],
        ended_at: ov.endedAt?.[o.order_number] ?? now,
        reason: ov.reasons?.[o.order_number],
      }));
    const doneDerived = (empty ? [] : DONE_ORDERS).map((o) =>
      deriveOrder(o, now, { online, printedUnacked: false }),
    );
    const done = [...justEnded, ...doneDerived].map((d) => ({
      ...d,
      addressPending: false,
      typeLabel: TYPE_LABEL[d.order_type],
      statusLabel: STATUS_LABEL[d.status],
      channelLabel: CHANNEL_LABEL[d.channel],
      totalLabel: euro(d.total_cents),
      endedLabel: clock(d.ended_at),
      history: historyOf(d, now),
    }));

    const alerts = [];
    // Offline (FA-14, ADR 0013): Pflicht-Meldung mit Anleitung; Papier statt Warteschlange.
    if (!online)
      alerts.push({
        kind: 'offline',
        tone: 'error',
        title: 'Keine Verbindung seit 19:41',
        text: 'Angezeigt ist der Stand von 19:41. Jetzt auf Papier weiterarbeiten:',
        steps: [
          'Neue Bestellungen auf Papier aufnehmen. Sie werden später nicht nachgetragen.',
          'Die KI nimmt gerade nichts an: Solange dieses Tablet offline ist, sagt sie Anrufern freundlich ab.',
          'Was jetzt abgeholt oder geliefert wird, auf dem Bon abhaken und nach der Rückkehr hier nachtragen.',
          'Druckt ein Bon nicht, bekommt die Küche einen handgeschriebenen Zettel; der Bon kommt nach.',
        ],
        gap: 'Automatische KI-Pause bei nicht erreichbarem Gerät fehlt im Backend (FA-14 1a, ADR 0013).',
      });
    // Vergessener Tagesabschluss (FA-16 9a, AP-046): auch die Annahme sieht ihn, der Betrieb läuft weiter.
    if (s === 'vortag')
      alerts.push({
        kind: 'vortag',
        tone: 'warning',
        title: 'Do 15.10. ist noch nicht abgeschlossen',
        text: 'Der Inhaber schließt den Tag ab, auch vom Handy. Der Betrieb läuft normal weiter.',
      });
    // Wieder verbunden: Dauer, KI wieder an, Nachtragen, nachgedruckte Bons (bis „Übergaben nachgetragen“).
    if (back && !ov.recovered) {
      alerts.push({
        kind: 'reconnected',
        tone: 'info',
        title: `Wieder verbunden seit ${clock(OUTAGE.to)} · ${Math.round((OUTAGE.to - OUTAGE.from) / 60)} Min offline`,
        text: 'Die KI nimmt wieder an. Was während des Ausfalls abgeholt oder geliefert wurde, jetzt nachtragen: beim Abhaken fragt flovu nach der Uhrzeit. Papier-Bestellungen bleiben auf Papier.',
        // „Alles“ wäre falsch, solange eine Bestellung „Adresse nachtragen“ trägt: Hier geht es um Übergaben.
        action: { act: 'recovered', label: 'Übergaben nachgetragen' },
      });
      alerts.push({
        kind: 'reprint',
        tone: 'warning',
        title: 'Bon 0418 wird jetzt nachgedruckt',
        text: 'Er konnte während des Ausfalls nicht drucken. Die Küche hat dafür schon einen handgeschriebenen Zettel: nicht doppelt kochen.',
        gap: 'Nachdruck nach der Rückkehr hängt am Druckweg (AP-002, Q8).',
      });
    }
    for (const o of open.filter((x) => x.needsAck)) {
      if (o.printedWithoutAck)
        alerts.push({
          kind: 'printed_unacked',
          tone: 'warning',
          order: o,
          title: `Bestellung ${o.order_number} wurde unquittiert gedruckt`,
          text: 'Die 2 Minuten sind abgelaufen, der Bon liegt in der Küche. Bitte trotzdem ansehen und quittieren.',
        });
      else
        alerts.push({
          kind: 'unacked',
          tone: 'attention',
          order: o,
          title: `Neue KI-Bestellung ${o.order_number}`,
          text: `Quittieren, damit der Bon druckt. Sonst druckt er automatisch in ${o.ackLeftLabel} Min.`,
        });
    }

    const counts = {
      open: open.length,
      delivery: open.filter((o) => o.order_type === 'delivery').length,
      pickup: open.filter((o) => o.order_type === 'pickup').length,
      takeaway: open.filter((o) => o.order_type === 'takeaway').length,
      overdue: open.filter((o) => o.overdueMin > 0).length,
      unacked: open.filter((o) => o.needsAck).length,
      toHandOver: open.filter((o) => o.next.key === 'handover').length,
      done: done.length,
    };

    for (const o of open) o.history = historyOf(o, now);
    // Uhrzeiten für „während des Ausfalls übergeben“ (5-Minuten-Raster im Ausfall)
    const outageTimes = [];
    for (let at = OUTAGE.from + 4 * 60; at < OUTAGE.to; at += 5 * 60)
      outageTimes.push({ at, label: clock(at) });
    return {
      state: s,
      recovery: back && !ov.recovered,
      outage: back ? { fromLabel: clock(OUTAGE.from), toLabel: clock(OUTAGE.to), times: outageTimes } : null,
      restaurant: 'Pizzeria Beispiel',
      businessDateLabel: 'Fr 16.10.',
      nowLabel: clock(now),
      online,
      staff: { name: 'Jana', role: 'Annahme', sinceLabel: '17:02' }, // angemeldet seit
      alerts,
      open,
      later,
      done,
      counts,
      newOrderTypes: [
        { key: 'delivery', label: 'Lieferung' },
        { key: 'pickup', label: 'Abholung' },
        { key: 'takeaway', label: 'Mitnehmen' },
      ],
    };
  }

  // Storno-Gründe der Annahme (CancelReasonSchema ohne „reklamation“: die gibt es nur für den Inhaber aus
  // einem Endzustand, FA-11 Runde 56).
  const CANCEL_REASONS = [
    { key: 'kunde_abgesagt', label: 'Kunde hat abgesagt' },
    { key: 'fehleingabe', label: 'Fehleingabe oder doppelt angelegt' },
    { key: 'artikel_nicht_lieferbar', label: 'Artikel nicht lieferbar' },
    { key: 'restaurant_kann_nicht_liefern', label: 'Restaurant kann nicht liefern' },
    { key: 'sonstiges', label: 'Sonstiges' },
  ];

  // Gründe für ended_unpaid (EndedUnpaidReasonSchema); je Art nur die passenden, „nicht zustellbar“ gibt es
  // nur bei Lieferung, „nicht abgeholt“ nur am Tresen.
  const UNPAID_REASONS = [
    { key: 'nicht_abgeholt', label: 'Nicht abgeholt', types: ['pickup', 'takeaway'] },
    { key: 'nicht_zustellbar', label: 'Nicht zustellbar', types: ['delivery'] },
    {
      key: 'annahme_verweigert',
      label: 'Kunde verweigert Annahme oder Zahlung',
      types: ['pickup', 'takeaway', 'delivery'],
    },
    { key: 'sonstiges', label: 'Sonstiges', types: ['pickup', 'takeaway', 'delivery'] },
  ];

  window.fluvoData = { getView, euro, CANCEL_REASONS, UNPAID_REASONS, ZONES };
  window.fluvoState = () => new URLSearchParams(location.search).get('state') || 'normal';
})();
