import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline';
import { encodeStarPrnt, renderReceipt } from '@fluvo/module-printing';
import { OrderDetailSchema, TenantProfileSchema } from '@fluvo/schemas';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Probedruck am echten Star-Drucker, ohne Datenbank, ohne Umgebungsdatei, ohne Schluessel: ein Stellvertreter fuer die
// CloudPRNT-Route im eigenen Netz bietet genau einen Bon an, erzeugt mit denselben Funktionen wie im Betrieb
// (`renderReceipt`, `encodeStarPrnt`). Gedacht fuer die Abnahme des Logos und des Bon-Bilds, bevor eine Aenderung
// ausgeliefert wird. Die Bestellung ist erfunden. Ablauf: CloudPRNT-Adresse des Druckers kurz auf die angezeigte
// Adresse stellen, Bon abwarten, Adresse zuruecksetzen. Enter bietet den Bon noch einmal an, q + Enter beendet.

const DEFAULT_PORT = 8787;
const PATH = '/cloudprnt';
const MEDIA_TYPE = 'application/vnd.star.starprnt';
const MAX_POLL_BYTES = 16 * 1024;

const restaurant = TenantProfileSchema.parse({
  name: 'Pizzeria Beispiel',
  timezone: 'Europe/Berlin',
  street_line: 'Musterstraße 1',
  postal_code: '12345',
  city: 'Musterstadt',
  phone: '030 23125 000',
});

const order = OrderDetailSchema.parse({
  id: '00000000-0000-4000-8000-000000000171',
  order_number: '171',
  order_type: 'delivery',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  current_revision: 1,
  business_date: '2026-12-08',
  received_at: '2026-12-08T17:42:00.000Z',
  due_at: '2026-12-08T18:27:00.000Z',
  confirmed_minutes: 45,
  quoted_minutes: null,
  subtotal_cents: 2550,
  total_cents: 2800,
  manual_total: null,
  combo_groups: [],
  positions: [
    {
      position_no: 1,
      quantity: 2,
      item_number: null,
      item_name: 'Pizza Margherita',
      variant_name: 'groß',
      unit_price_cents: 1050,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
      line_total_cents: 2100,
    },
    {
      position_no: 2,
      quantity: 1,
      item_number: null,
      item_name: 'Tiramisu',
      variant_name: null,
      unit_price_cents: 450,
      choices: [],
      options: [],
      removals: [],
      credit_cents: 0,
      note: null,
      offer: null,
      line_total_cents: 450,
    },
  ],
  customer: {
    contact_name: 'Erika Probedruck',
    contact_phone: '+49 30 23125 171',
    note: null,
    address: {
      street: 'Teststraße',
      house_number: '1',
      postal_code: '12345',
      city_district: 'Musterstadt',
      floor: null,
    },
  },
  delivery: { zone_name: 'Nord', fee_cents: 250 },
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
});

const job = encodeStarPrnt(
  renderReceipt({ order, restaurant, bon_type: 'initial', copy: 'station' }),
);

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

// `null`: Angabe unbrauchbar; die Meldung kommt vom Aufrufer, ohne Stacktrace.
function portFromArgs(args: readonly string[]): number | null {
  const index = args.indexOf('--port');
  if (index === -1) return DEFAULT_PORT;
  const port = Number(args[index + 1]);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null;
}

// Der Statuscode kommt aus dem Netz; nur harmlose Zeichen gehen ins Terminal, keine Steuerzeichen.
function printableCode(raw: string | null): string {
  const code = (raw ?? '').slice(0, 8);
  return /^[0-9A-Za-z ]+$/.test(code) ? code : '-';
}

let offered = true;

// Der Drucker fragt per POST, ob ein Auftrag wartet. Den Inhalt der Abfrage braucht der Probedruck nicht; er wird nur
// bis zur Grenze gelesen und verworfen.
function answerPoll(req: IncomingMessage, res: ServerResponse): void {
  let size = 0;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_POLL_BYTES) req.destroy();
  });
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify(
        offered
          ? { jobReady: true, mediaTypes: [MEDIA_TYPE], jobToken: 'probe' }
          : { jobReady: false },
      ),
    );
  });
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://printer.invalid');
  if (url.pathname !== PATH) {
    res.writeHead(404).end();
    return;
  }
  if (req.method === 'POST') {
    answerPoll(req, res);
  } else if (req.method === 'GET') {
    if (!offered) {
      res.writeHead(404).end();
      return;
    }
    print('Drucker holt den Probe-Bon ab.');
    res.writeHead(200, { 'Content-Type': MEDIA_TYPE, 'Content-Length': job.length });
    res.end(job);
  } else if (req.method === 'DELETE') {
    print(
      `Drucker meldet Code ${printableCode(url.searchParams.get('code'))}. Enter = noch einmal drucken, q + Enter = beenden.`,
    );
    offered = false;
    res.writeHead(200).end();
  } else {
    res.writeHead(405).end();
  }
}

function start(port: number): void {
  const server = createServer(handle);
  const input = createInterface({ input: process.stdin });

  const stop = (): void => {
    input.close();
    process.stdin.destroy();
    server.close();
  };

  server.on('error', (error) => {
    process.stderr.write(`Probedruck konnte nicht starten: ${error.message}\n`);
    process.exitCode = 1;
    stop();
    // Unter Windows haelt eine Eingabe per Leitung den Prozess auch nach dem Schliessen am Leben; ohne Server gibt es
    // nichts mehr zu tun.
    setTimeout(() => process.exit(1), 1000).unref();
  });

  server.listen(port, '0.0.0.0', () => {
    const addresses = Object.values(networkInterfaces())
      .flat()
      .filter((entry) => entry !== undefined && entry.family === 'IPv4' && !entry.internal)
      .map((entry) => entry?.address ?? '');
    print(
      'Probedruck bereit. CloudPRNT-Adresse für den Drucker — die aus dem Heimnetz nehmen, meist 192.168.…:',
    );
    for (const address of addresses) print(`  http://${address}:${port}${PATH}`);
    print('Der Bon wartet. Enter = noch einmal anbieten · q + Enter = beenden.');
  });

  input.on('line', (line) => {
    if (line.trim().toLowerCase() === 'q') {
      stop();
      return;
    }
    offered = true;
    print('Bon wird beim nächsten Abfragen des Druckers angeboten.');
  });
}

const port = portFromArgs(process.argv.slice(2));
if (port === null) {
  process.stderr.write('--port erwartet eine Zahl zwischen 1024 und 65535.\n');
  process.exitCode = 1;
} else {
  start(port);
}
