// Fälle für die Erlaubnisliste des Betreiber-Namens in server.env (ADR 0071 Nachtrag 2026-12-11). Dieselbe Regel steht
// zweimal in Bash: in deploy/server/lib.sh (deploy.sh, rollback.sh, recreate-proxy.sh) und in
// deploy/server/host/prepare-server.sh, das ohne lib.sh läuft. Beide Tests prüfen gegen diese eine Tabelle, damit die
// Kopien nicht auseinanderlaufen. Adressen nur aus den Bereichen für Dokumentation.
//
// Der Wert landet in der YAML-Datei des Türstehers: nur 0-9, a-f, A-F, `.`, `:`, `/` und `,`, jeder Eintrag eine CIDR.
// Dazu ein Mindest-Präfix — IPv4 ab /24, IPv6 ab /48 —, damit ein vertipptes `/3` statt `/32` oder ein `/0` nicht still
// öffnet, und kein IPv4 in IPv6-Schreibweise. „Alle erlaubt“ gibt es nur über die fehlende Zeile.
import { expect } from 'vitest';

export const ALLOW = 'FLOVU_OPERATOR_ALLOW';
export const ALLOW_ADDRESS = '198.51.100.77';

export const ALLOW_VALID = [
  { label: 'with one IPv4 address', value: `${ALLOW_ADDRESS}/32` },
  { label: 'with IPv4 and an IPv6 net', value: `${ALLOW_ADDRESS}/32,2001:db8:77:1::/64` },
  { label: 'with a full IPv6 address in upper case', value: '2001:DB8:77:0:0:0:0:1/128' },
  { label: 'with an IPv4 /24 net', value: '198.51.100.0/24' },
  { label: 'with an IPv6 /48 net', value: '2001:db8:77::/48' },
  {
    label: 'with an IPv6 /64 net and an IPv4 /32',
    value: `2001:db8:77:1::/64,${ALLOW_ADDRESS}/32`,
  },
  { label: 'with one IPv6 address', value: '2001:db8::77/128' },
  {
    label: 'with ffff where a mapped address has it, behind a real net',
    value: '2001:db8::ffff:0:0/96',
  },
];

// Zu weite Bereiche: Die Meldung nennt den Grund (Präfix zu weit), nie den Wert.
export const ALLOW_TOO_WIDE = [
  { label: 'that lets every IPv4 and IPv6 address in', value: '0.0.0.0/0,::/0' },
  { label: 'that lets every IPv6 address in', value: '::/0' },
  { label: 'with an IPv4 /0', value: `${ALLOW_ADDRESS}/0` },
  { label: 'with an IPv4 /3 instead of /32', value: `${ALLOW_ADDRESS}/3` },
  { label: 'with an IPv4 /23', value: '198.51.100.0/23' },
  { label: 'with an IPv6 /6', value: '2001:db8::/6' },
  { label: 'with an IPv6 /47', value: '2001:db8::/47' },
  { label: 'with one too wide entry after a good one', value: `${ALLOW_ADDRESS}/32,2001:db8::/47` },
];

export const ALLOW_MALFORMED = [
  { label: 'that is empty', value: '' },
  { label: 'without a prefix', value: ALLOW_ADDRESS },
  { label: 'with a prefix above 32', value: `${ALLOW_ADDRESS}/33` },
  { label: 'with an IPv6 prefix above 128', value: '2001:db8:77::/129' },
  { label: 'with an octet above 255', value: '198.51.100.277/32' },
  { label: 'with a leading zero in an octet', value: '198.51.100.077/32' },
  { label: 'with a space', value: `${ALLOW_ADDRESS}/32, 2001:db8:77::/48` },
  { label: 'with an empty entry', value: `${ALLOW_ADDRESS}/32,,2001:db8:77::/48` },
  { label: 'with a trailing comma', value: `${ALLOW_ADDRESS}/32,` },
  { label: 'with a quote', value: `${ALLOW_ADDRESS}/32'` },
  { label: 'with a comment sign', value: `${ALLOW_ADDRESS}/32#x` },
  { label: 'with a template', value: '{{ env "FLOVU_PUBLIC_HOST" }}' },
  { label: 'with :: twice', value: '2001:db8::77::/64' },
  { label: 'with five hex digits in a group', value: '2001:db8:77777::/64' },
  { label: 'with nine groups', value: '1:2:3:4:5:6:7:8:9/128' },
  { label: 'with a carriage return', value: `${ALLOW_ADDRESS}/32\r` },
];

// IPv4 in IPv6-Schreibweise (`::ffff:0:0/96`): Der Türsteher wertet einen solchen Eintrag wie IPv4, `::ffff:0:0/96`
// also wie `0.0.0.0/0` — das Mindest-Präfix für IPv6 griffe nicht. Abgelehnt in jeder Schreibweise, die mit 80 Null-Bits
// und `ffff` beginnt, gleich welches Präfix. Eingebettet nur 192.0.2.0/24 (c000:02xx) oder die Null-Form.
export const ALLOW_MAPPED = [
  { label: 'with every IPv4 address as mapped IPv6', value: '::ffff:0:0/96' },
  { label: 'with a mapped IPv4 net', value: '::ffff:c000:200/120' },
  { label: 'with one mapped IPv4 address', value: '::ffff:c000:201/128' },
  { label: 'with a mapped address in dotted form', value: '::ffff:192.0.2.1/128' },
  { label: 'with a mapped net written out', value: '0:0:0:0:0:ffff:c000:200/120' },
  {
    label: 'with a mapped net with leading zeros',
    value: '0000:0000:0000:0000:0000:ffff:c000:0200/120',
  },
  { label: 'with a mapped net in upper case', value: '::FFFF:C000:200/120' },
  { label: 'with a mapped net shortened after a zero group', value: '0::ffff:c000:200/120' },
  { label: 'with a mapped net shortened before a zero group', value: '::0:ffff:c000:200/120' },
  { label: 'with a mapped net shortened between zero groups', value: '0:0::0:ffff:c000:200/120' },
  { label: 'with a mapped net with a short prefix', value: '::ffff:0:0/80' },
  {
    label: 'with a mapped net after a good entry',
    value: `${ALLOW_ADDRESS}/32,::ffff:c000:200/120`,
  },
];

export const ALLOW_INVALID = [...ALLOW_MALFORMED, ...ALLOW_TOO_WIDE, ...ALLOW_MAPPED];

// Zeilen in server.env, die Compose anders liest als die Skripte zeilenweise: Compose entfernt Anführungszeichen, kennt
// `export` und `NAME: wert`, nimmt bei doppelter Zeile die letzte und liest einen Wert in Anführungszeichen über mehrere
// Zeilen. Geprüft wäre sonst etwas anderes, als der Türsteher bekommt; die Skripte lehnen solche Zeilen ab.
export const ALLOW_LINE_FORMS = [
  { label: 'twice', lines: [`${ALLOW}=${ALLOW_ADDRESS}/32`, `${ALLOW}=0.0.0.0/0,::/0`] },
  { label: 'with export in front', lines: [`export ${ALLOW}=${ALLOW_ADDRESS}/32`] },
  { label: 'with a space before the equals sign', lines: [`${ALLOW} =${ALLOW_ADDRESS}/32`] },
  { label: 'with a space in front', lines: [` ${ALLOW}=${ALLOW_ADDRESS}/32`] },
  { label: 'with a colon instead of the equals sign', lines: [`${ALLOW}: ${ALLOW_ADDRESS}/32`] },
  { label: 'in double quotes', lines: [`${ALLOW}="0.0.0.0/0,::/0"`] },
  { label: 'in single quotes', lines: [`${ALLOW}='${ALLOW_ADDRESS}/32'`] },
  {
    label: 'inside a double-quoted value of another line',
    lines: ['DEPLOY_CHECK_NOTE="x', `${ALLOW}=${ALLOW_ADDRESS}/32`, '"'],
  },
  {
    label: 'inside a single-quoted value of another line',
    lines: ["DEPLOY_CHECK_NOTE='x", `${ALLOW}=${ALLOW_ADDRESS}/32`, "'"],
  },
  {
    label: 'inside a double-quoted value that ends in an escaped quote',
    lines: ['DEPLOY_CHECK_NOTE="x\\"', `${ALLOW}=${ALLOW_ADDRESS}/32`, '"'],
  },
];

// Vorgabe der Aufstellung, wenn server.env keine Zeile trägt (deploy/server/compose.yml, Dienst proxy).
export const ALLOW_DEFAULT = '0.0.0.0/0,::/0';
export const ALLOW_NARROW = `${ALLOW_ADDRESS}/32`;

// Zeilen, die jede Form-Regel der Skripte bestehen, die Compose aber womöglich anders liest: `compose` ist der Wert, den
// Docker Compose v5.5.1 dem Türsteher dafür gab (`docker compose … config --format json proxy`). Ein Rückstrich vor
// dem schließenden einfachen Anführungszeichen hält den Wert offen; ein BOM am Dateianfang verbirgt das öffnende
// Anführungszeichen vor dem zeilenweisen Lesen. Im Nachbau entscheidet die Steuerdatei mit diesem Wert, kein Parser;
// was Compose wirklich tut, belegt `pnpm check:deploy` (tools/deploy-check/stack.mjs) gegen echtes Docker.
// `first`: Die Zeilen stehen am Anfang der Datei.
export const ALLOW_READ_BY_COMPOSE = [
  {
    label: 'after a single-quoted value that ends in a backslash',
    lines: ["DEPLOY_CHECK_NOTE='abc\\'", `${ALLOW}=${ALLOW_NARROW}`, "#'"],
    compose: ALLOW_DEFAULT,
  },
  {
    label: 'inside a double-quoted value behind a byte order mark',
    lines: ['\uFEFFDEPLOY_CHECK_NOTE="abc', `${ALLOW}=${ALLOW_NARROW}`, '"'],
    first: true,
    compose: ALLOW_DEFAULT,
  },
  {
    label: 'after a single-quoted value that ends in two backslashes',
    lines: ["DEPLOY_CHECK_NOTE='abc\\\\'", `${ALLOW}=${ALLOW_NARROW}`, "#'"],
    compose: ALLOW_NARROW,
  },
  {
    label: 'after a double-quoted value that ends in two backslashes',
    lines: ['DEPLOY_CHECK_NOTE="abc\\\\"', `${ALLOW}=${ALLOW_NARROW}`, '#"'],
    compose: ALLOW_NARROW,
  },
];

/** server.env aus den Grundzeilen und den Zeilen eines Falls aus ALLOW_READ_BY_COMPOSE. */
export function withAllowLines(baseText, { lines, first = false }) {
  const text = `${lines.join('\n')}\n`;
  return first ? `${text}${baseText}` : `${baseText}${text}`;
}

// Die Meldung nennt den Feldnamen, nie den Wert.
export function expectAllowNamedNotShown(output, value) {
  expect(output).toContain(ALLOW);
  expect(output).not.toContain(ALLOW_ADDRESS);
  if (value.trim() !== '') expect(output).not.toContain(value.trim());
}

// Ein zu weiter Bereich wird mit seinem Grund abgelehnt, damit niemand nach einem Tippfehler im Zeichensatz sucht.
export function expectTooWideNamed(output) {
  expect(output).toMatch(/Präfix zu weit/);
  expect(output).toMatch(/IPv4 ab \/24/);
  expect(output).toMatch(/IPv6 ab \/48/);
}

export function expectMappedNamed(output) {
  expect(output).toMatch(/IPv4 in IPv6-Schreibweise nicht erlaubt, IPv4 direkt eintragen/);
}
