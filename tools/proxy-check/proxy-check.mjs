// Reine Bausteine von `pnpm check:proxy` (ADR 0061): Einstellungen des Türstehers lesen und die Antworten
// der Absender-Container bewerten. Kein Docker, kein Netz — das macht cli.mjs. Jede Funktion gibt eine
// Liste von Befunden zurück; leer heißt bestanden.

// Offizielles Image, per Digest festgeschrieben wie Node- und PostGIS-Image. Erneuern über den normalen
// Deploy-Weg, zuerst auf dem Testserver (ADR 0059 Frage 11).
export const TRAEFIK_IMAGE =
  'traefik:v3.7.19@sha256:b7b1b31e6440de0b1f7c4e0f6cf0a0f3f004866761d30c025fe00c80daaf7d9c';

const PINNED = /^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/;

/** Das Node-Image aus dem `ARG NODE_IMAGE` des Dockerfiles — nur mit Tag und Digest. */
export function nodeImageFromDockerfile(text) {
  const match = /^ARG NODE_IMAGE=(\S+)\s*$/m.exec(text);
  const image = match?.[1];
  if (image === undefined || !PINNED.test(image)) return undefined;
  return image;
}

// Kommentare zählen nicht: ein Hinweis „kein Docker-Anbieter“ ist kein Docker-Anbieter.
function withoutComments(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)#.*$/, ''))
    .join('\n');
}

// Was in keiner Einstellung des Türstehers stehen darf: Anbieter außer Datei, Dashboard/API, Zugriffs-
// protokoll, Messwerte nach außen, Vertrauen in mitgeschickte Absender-Angaben, der Docker-Socket.
const FORBIDDEN_KEYS = [
  'docker',
  'swarm',
  'kubernetesIngress',
  'kubernetesCRD',
  'kubernetesGateway',
  'consulCatalog',
  'nomad',
  'ecs',
  'http',
  'api',
  'dashboard',
  'accessLog',
  'ping',
  'metrics',
  'tracing',
  'experimental',
  'forwardedHeaders',
  'proxyProtocol',
  'pilot',
  'hub',
];

const REQUIRED_STATIC = [
  [/^\s*checkNewVersion:\s*false\s*$/m, 'Versionsprüfung nach außen nicht ausdrücklich aus'],
  [/^\s*sendAnonymousUsage:\s*false\s*$/m, 'anonyme Nutzungsmeldung nicht ausdrücklich aus'],
  [/^\s*level:\s*ERROR\s*$/m, 'Protokoll nicht auf Stufe Fehler'],
];

/** Statische Einstellungen: nur Datei-Anbieter, nichts nach außen, kein Zugriffsprotokoll. */
export function staticConfigFindings(text) {
  const plain = withoutComments(text);
  const findings = [];
  for (const key of FORBIDDEN_KEYS) {
    if (new RegExp(`^\\s*${key}\\s*:`, 'm').test(plain)) findings.push(`verbotener Eintrag: ${key}`);
  }
  if (/docker\.sock/.test(plain)) findings.push('Docker-Socket erwähnt');
  // Kurzschreibweise ({ … }) und Schlüssel in Anführungszeichen entgingen der Suche nach Einträgen.
  if (/[{}]|^\s*['"]/m.test(plain)) findings.push('Kurzschreibweise oder Schlüssel in Anführungszeichen');
  for (const [pattern, finding] of REQUIRED_STATIC) {
    if (!pattern.test(plain)) findings.push(finding);
  }
  return findings;
}

// Router auf dem Klartext-Eingang `web`. Erlaubt ist genau eine Schreibweise, `entryPoints: [web]` oder
// `entryPoints: [websecure]` in derselben Zeile; alles andere ist ein Befund, auch wenn es harmlos wäre — so
// bleibt die Textprüfung im Zweifel rot statt eine ungewohnte Schreibweise zu übersehen. Router werden an jedem
// Schlüssel der Einrückung 4 getrennt; in einem Klartext-Block muss jeder Dienst der leere sein.
function plaintextRouterFindings(plain) {
  const findings = [];
  const entryLines = plain.split('\n').filter((line) => /^\s*entryPoints\s*:/.test(line));
  if (entryLines.some((line) => !/^\s*entryPoints:\s*\[(?:web|websecure)\]\s*$/.test(line))) {
    findings.push('entryPoints nur als [web] oder [websecure]');
  }
  const blocks = plain.split(/^ {4}(?=[^\s:#][^:]*:\s*$)/m);
  const routers = blocks.filter((block) => /entryPoints:[^\n]*\bweb\b/.test(block));
  if (routers.length === 0) findings.push('kein Weg auf dem Klartext-Eingang');
  for (const block of routers) {
    const services = block.match(/^\s*service:.*$/gm) ?? [];
    if (services.length === 0 || services.some((line) => !/^\s*service:\s*noop@internal\s*$/.test(line))) {
      findings.push('ein Klartext-Weg kann fluvo erreichen');
    }
  }
  const api = routers.filter((block) => block.includes('/api'));
  if (api.length === 0 || !api.every((block) => /middlewares:\s*\[reject-plaintext\]/.test(block))) {
    findings.push('/api ohne HTTPS wird nicht abgelehnt');
  }
  return findings;
}

// fluvo (Fastify) schließt ruhende Verbindungen nach 72 s. Der Türsteher muss sie vorher schließen, sonst kann er
// eine gerade geschlossene wiederverwenden, und ein POST bekäme 502, ohne fluvo zu erreichen.
const KEEP_ALIVE_SECONDS = 72;

export function transportFindings(text) {
  const plain = withoutComments(text);
  const findings = [];
  if (!/^\s*serversTransport:\s*fluvo\s*$/m.test(plain)) findings.push('Dienst fluvo ohne eigenen Transport');
  const idle = /^\s*idleConnTimeout:\s*(\d+)s\s*$/m.exec(plain);
  if (idle === null || Number(idle[1]) >= KEEP_ALIVE_SECONDS) {
    findings.push('ruhende Verbindungen zu fluvo nicht vor fluvo geschlossen');
  }
  return findings;
}

/** Dynamische Einstellungen: Bremsen kürzen IPv6 auf /64, HSTS ohne Unter-Adressen und Vorladeliste. */
export function dynamicConfigFindings(text) {
  const plain = withoutComments(text);
  const findings = [];
  const limits = (plain.match(/^\s*rateLimit\s*:/gm) ?? []).length;
  const subnets = (plain.match(/^\s*ipv6Subnet:\s*64\s*$/gm) ?? []).length;
  // Drucker, übriger Verkehr der Restaurants, Betreiber-Bereich (ADR 0071 Punkt 1).
  if (limits !== 3) findings.push(`erwartet drei Bremsen, gefunden ${limits}`);
  if (subnets !== limits) findings.push('nicht jede Bremse kürzt IPv6 auf /64');
  if (/^\s*(?:depth|excludedIPs|requestHeaderName|requestHost)\s*:/m.test(plain)) {
    findings.push('Bremse liest die Absender-Angabe statt der Socket-Adresse');
  }
  // Kurzschreibweise ({ … }) und Schlüssel in Anführungszeichen entgingen der Suche; einzige Ausnahme `tls: {}`.
  // Vorlagen-Ausdrücke in Anführungszeichen ('{{ env … }}') sind Werte, keine Kurzschreibweise; ebenso der
  // Rechnername aus der Umgebung in einer Regel (Host(`{{ env "NAME" }}`)).
  const flow = plain
    .split('\n')
    .map((line) =>
      line.replace(/'\{\{[^']*\}\}'/g, "''").replace(/`\{\{ env "[A-Z][A-Z0-9_]*" \}\}`/g, '``'),
    )
    .filter((line) => /[{}]/.test(line) && !/^\s*tls:\s*\{\}\s*$/.test(line));
  if (flow.length > 0 || /^\s*['"][\w-]+['"]\s*:/m.test(plain)) {
    findings.push('Kurzschreibweise oder Schlüssel in Anführungszeichen');
  }
  findings.push(...plaintextRouterFindings(plain));
  if (!/^\s*stsIncludeSubdomains:\s*false\s*$/m.test(plain)) findings.push('HSTS mit Unter-Adressen');
  if (!/^\s*stsPreload:\s*false\s*$/m.test(plain)) findings.push('HSTS mit Vorladeliste');
  if (/docker\.sock/.test(plain)) findings.push('Docker-Socket erwähnt');
  return findings;
}

/** Bremse hat (oder hat gerade nicht) zugeschlagen. `statuses` zählt Antworten je Status. */
export function throttleFindings(label, statuses, { expectThrottled }) {
  if (statuses === undefined || typeof statuses !== 'object') return [`${label}: keine Antworten`];
  const other = Object.keys(statuses).filter((status) => status !== '200' && status !== '429');
  if (other.length > 0) return [`${label}: unerwarteter Status ${other.join(', ')}`];
  const limited = statuses['429'] ?? 0;
  if (expectThrottled && limited === 0) return [`${label}: nicht gebremst`];
  if (!expectThrottled && limited > 0) return [`${label}: ${limited}× gebremst, erwartet keinmal`];
  return [];
}

function parseBody(body) {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * Eine Anfrage über HTTPS: Sie erreicht das Programm, das die echte Absender-Adresse als einzigen Eintrag
 * der Absender-Angabe sieht, den Rechnernamen unverändert, und kommt vom Türsteher. Beim Browser kommen
 * HSTS und die Sicherheits-Header des Programms an.
 */
export function forwardingFindings(response, { label, clientIp, host, proxySocket, hstsSeconds }) {
  if (response?.status !== 200) return [`${label}: Status ${response?.status ?? 'keiner'}`];
  const findings = [];
  const seen = parseBody(response.body);
  if (seen === undefined) return [`${label}: Antwort nicht vom Programm`];
  if (seen.forwardedFor !== clientIp) findings.push(`${label}: Absender-Angabe nicht die echte`);
  if (seen.host !== host) findings.push(`${label}: Rechnername verändert`);
  if (seen.socket !== proxySocket) findings.push(`${label}: Anfrage nicht vom Türsteher`);
  const hsts = response.headers?.['strict-transport-security'];
  if (hsts !== `max-age=${hstsSeconds}`) findings.push(`${label}: HSTS fehlt oder falsch`);
  if (response.headers?.['x-content-type-options'] !== 'nosniff') {
    findings.push(`${label}: Sicherheits-Header des Programms fehlt`);
  }
  if (response.headers?.['content-security-policy'] === undefined) {
    findings.push(`${label}: CSP des Programms fehlt`);
  }
  return findings;
}

/** Port 80: /api wird abgelehnt (nie umgeleitet), ohne Echo; Seitenaufrufe gehen auf HTTPS. */
export function plaintextFindings({ api, page }, { pageLocation }) {
  const findings = [];
  if (api?.status !== 403) findings.push(`/api ohne HTTPS: Status ${api?.status ?? 'keiner'}`);
  if (api?.headers?.location !== undefined) findings.push('/api ohne HTTPS wird umgeleitet');
  if (parseBody(api?.body ?? '') !== undefined) findings.push('/api ohne HTTPS erreicht das Programm');
  if (page?.status !== 301) findings.push(`Seite ohne HTTPS: Status ${page?.status ?? 'keiner'}`);
  if (page?.headers?.location !== pageLocation) findings.push('Seite ohne HTTPS: falsches Ziel');
  return findings;
}

/**
 * Betreiber-Bereich (ADR 0071 Punkt 1): `operator` ist eine Anfrage an /api/operator unter dem Betreiber-Namen,
 * `elsewhere` dieselbe unter dem Namen der Restaurants. Die erste erreicht das Programm mit unverändertem Namen,
 * die zweite endet am Türsteher (403).
 */
export function operatorPathFindings(
  { operator, elsewhere, variants = {}, restaurant = {} },
  { operatorHost },
) {
  const findings = [];
  const seen = parseBody(operator?.body ?? '');
  if (operator?.status !== 200 || seen === undefined) {
    findings.push(`Betreiber-Name erreicht das Programm nicht (Status ${operator?.status ?? 'keiner'})`);
  } else if (seen.host !== operatorHost) {
    findings.push('Betreiber-Name kommt verändert beim Programm an');
  }
  if (elsewhere?.status !== 403) {
    findings.push(`/api/operator unter fremdem Namen: Status ${elsewhere?.status ?? 'keiner'}`);
  }
  if (parseBody(elsewhere?.body ?? '') !== undefined) {
    findings.push('/api/operator unter fremdem Namen erreicht das Programm');
  }
  // Andere Schreibweisen: abgelehnt (403 von der Sperre, oder 400, wenn der Türsteher den Pfad schon als kaputt
  // verwirft), nie beim Programm.
  for (const [path, response] of Object.entries(variants)) {
    const status = response?.status;
    if (status !== 403 && status !== 400) {
      findings.push(`${path} unter fremdem Namen: Status ${status ?? 'keiner'}`);
    }
    if (parseBody(response?.body ?? '') !== undefined) {
      findings.push(`${path} unter fremdem Namen erreicht das Programm`);
    }
  }
  for (const [path, response] of Object.entries(restaurant)) {
    if (response?.status !== 200 || parseBody(response?.body ?? '') === undefined) {
      findings.push(`Restaurant-Weg ${path} erreicht das Programm nicht (Status ${response?.status ?? 'keiner'})`);
    }
  }
  return findings;
}

/** Welche der Werte im Protokoll stehen — nur ihre Namen, nie die Werte selbst. */
export function logFindings(logText, secrets) {
  return Object.entries(secrets)
    .filter(([, value]) => value !== '' && logText.includes(value))
    .map(([name]) => `Protokoll des Türstehers enthält ${name}`);
}
