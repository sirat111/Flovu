// Einstellungen des Türstehers auf dem Server (deploy/server/proxy), statisch geprüft: gleich mit den geteilten aus
// deploy/proxy, jeder Weg an einen Rechnernamen aus der Umgebung gebunden, der Betreiber-Bereich getrennt (ADR 0071).
// Eigene Datei neben server-check.mjs, weil diese Regeln Traefik betreffen und nicht die Aufstellung in Compose. Rein,
// ohne Docker; Befunde nennen Wege und Dateien, nie einen Rechnernamen.
import { staticConfigFindings } from '../proxy-check/proxy-check.mjs';
import { isObject, listOf, parseYaml, withoutComment } from './settings-yaml.mjs';

// ---------------------------------------------------------------------------------------------------
// Türsteher des Servers

// Oberste Abschnitte ohne Kommentare und Leerzeilen, je Name der eingerückte Rest als Text.
function topLevelSections(text) {
  const sections = {};
  let current;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trimEnd();
    if (line === '') continue;
    const key = /^([A-Za-z][\w-]*)\s*:/.exec(line)?.[1];
    if (key !== undefined) {
      current = key;
      sections[current] = [line];
    } else if (current !== undefined) {
      sections[current].push(line);
    }
  }
  return Object.fromEntries(
    Object.entries(sections).map(([key, lines]) => [key, lines.join('\n')]),
  );
}

const RESOLVERS = 'certificatesResolvers';

/**
 * Statische Datei des Türstehers auf dem Server: die geteilte Datei aus deploy/proxy unverändert, dazu nur
 * die Zertifikatsstelle (HTTP-Prüfung am Eingang web, Ablage unter /acme, ohne Mail-Adresse).
 */
export function serverTraefikFindings(serverText, sharedText) {
  const findings = [...staticConfigFindings(serverText)];
  const own = topLevelSections(serverText);
  const shared = topLevelSections(sharedText);
  for (const [key, text] of Object.entries(shared)) {
    if (own[key] === undefined) findings.push(`Abschnitt ${key} der geteilten Datei fehlt`);
    else if (own[key] !== text) findings.push(`Abschnitt ${key} weicht von der geteilten Datei ab`);
  }
  for (const key of Object.keys(own)) {
    if (shared[key] === undefined && key !== RESOLVERS) {
      findings.push(`zusätzlicher Abschnitt ${key} neben ${RESOLVERS}`);
    }
  }
  const resolvers = own[RESOLVERS];
  if (resolvers === undefined) return [...findings, `Abschnitt ${RESOLVERS} fehlt`];
  if (!/^\s*storage:\s*\/acme\/[^/\s]+\.json\s*$/m.test(resolvers)) {
    findings.push('Zertifikate nicht unter /acme abgelegt (storage)');
  }
  if (
    !/^\s*httpChallenge:\s*$/m.test(resolvers) ||
    !/^\s*entryPoint:\s*web\s*$/m.test(resolvers) ||
    /^\s*(?:tlsChallenge|dnsChallenge|entryPoint:\s*(?!web\s*$)\S)/m.test(resolvers)
  ) {
    findings.push('Zertifikatsstelle prüft nicht nur per httpChallenge am Eingang web');
  }
  if (/^\s*email\s*:/m.test(resolvers)) findings.push('Mail-Adresse an der Zertifikatsstelle');
  return findings;
}

// ---------------------------------------------------------------------------------------------------
// Bindung des Türstehers an die Domain

// Der einzige erlaubte Rechnername in einer Regel: der aus der Umgebung des Türstehers.
const PUBLIC_HOST_TEMPLATE = '{{ env "FLOVU_PUBLIC_HOST" }}';
const HOST_RULE = `Host(\`${PUBLIC_HOST_TEMPLATE}\`)`;
const CERT_RESOLVER = 'letsencrypt';
const TLS_MIN_VERSIONS = new Set(['VersionTLS12', 'VersionTLS13']);

// Ebene jeder Stelle einer Regel: Klammern zählen, Text in Backticks nicht.
function depths(rule) {
  const result = [];
  let depth = 0;
  let quoted = false;
  for (const c of rule) {
    if (c === '`') quoted = !quoted;
    else if (!quoted && c === '(') depth += 1;
    else if (!quoted && c === ')') depth -= 1;
    result.push({ c, depth, quoted });
  }
  return result;
}

// Ein Oder auf oberster Ebene neben der Host-Regel ließe den anderen Zweig ohne Namen gelten.
function hasTopLevelOr(rule) {
  const levels = depths(rule);
  return levels.some(
    ({ c, depth, quoted }, i) => !quoted && depth === 0 && c === '|' && levels[i + 1]?.c === '|',
  );
}

// `(A || B)` → `A || B`, nur wenn die erste Klammer erst am Ende schließt.
function withoutOuterParens(rule) {
  if (!rule.startsWith('(') || !rule.endsWith(')')) return rule;
  const levels = depths(rule);
  const closesEarly = levels.slice(0, -1).some(({ depth }) => depth === 0);
  return closesEarly ? rule : rule.slice(1, -1);
}

const BOUND_RULE = /^Host\(`\{\{ env "FLOVU_PUBLIC_HOST" \}\}`\)\s*&&\s*(.+)$/;
// Der Betreiber-Bereich hat einen eigenen Namen (ADR 0071 Punkt 1); seine Wege sind an ihn gebunden, in der
// geteilten Datei wie auf dem Server.
const OPERATOR_HOST_TEMPLATE = '{{ env "FLOVU_OPERATOR_HOST" }}';
const OPERATOR_HOST_RULE = `Host(\`${OPERATOR_HOST_TEMPLATE}\`)`;
const OPERATOR_BOUND_RULE = /^Host\(`\{\{ env "FLOVU_OPERATOR_HOST" \}\}`\)\s*&&\s*(.+)$/;
const HOST_TEMPLATES = new Set([PUBLIC_HOST_TEMPLATE, OPERATOR_HOST_TEMPLATE]);

function boundTo(rule, hostRule, pattern) {
  if (typeof rule !== 'string') return false;
  const text = rule.trim();
  if (text === hostRule) return true;
  const rest = pattern.exec(text)?.[1];
  return rest !== undefined && !hasTopLevelOr(rest);
}

const boundToOperator = (rule) => boundTo(rule, OPERATOR_HOST_RULE, OPERATOR_BOUND_RULE);
const boundRule = (rule) => boundTo(rule, HOST_RULE, BOUND_RULE) || boundToOperator(rule);

function sectionsOf(files, read) {
  return Object.values(files).map((text) => read(parseYaml(text)));
}

const entryPointsOf = (router) =>
  (Array.isArray(router.entryPoints) ? router.entryPoints : [router.entryPoints]).map(String);

function tlsFindings(name, tls, options) {
  if (!isObject(tls)) return [`Weg ${name}: HTTPS ohne tls und certResolver`];
  const findings = [];
  if (tls.certResolver !== CERT_RESOLVER) {
    findings.push(`Weg ${name}: tls ohne certResolver ${CERT_RESOLVER}`);
  }
  const optionName = typeof tls.options === 'string' ? tls.options : 'default';
  const option = options[optionName];
  if (!isObject(option)) {
    return [
      ...findings,
      `Weg ${name}: TLS-Einstellung ${optionName} fehlt (options mit minVersion und sniStrict)`,
    ];
  }
  if (!TLS_MIN_VERSIONS.has(String(option.minVersion ?? ''))) {
    findings.push(
      `Weg ${name}: TLS-Einstellung ${optionName} ohne minVersion VersionTLS12 oder höher`,
    );
  }
  if (String(option.sniStrict ?? '') !== 'true') {
    findings.push(`Weg ${name}: TLS-Einstellung ${optionName} ohne sniStrict: true`);
  }
  return findings;
}

/**
 * Dynamische Einstellungen des Server-Türstehers ({ Pfad: Text }, alle Dateien des eingebundenen Ordners):
 * Jeder Weg verlangt den Rechnernamen aus FLOVU_PUBLIC_HOST; jeder HTTPS-Weg holt sein Zertifikat bei der
 * Zertifikatsstelle und läuft mit TLS-Einstellungen ab 1.2 und strenger SNI.
 */
export function domainBindingFindings(files) {
  const routers = sectionsOf(files, (doc) => doc.http?.routers)
    .filter(isObject)
    .flatMap((routers) => Object.entries(routers));
  if (routers.length === 0) return ['keine Wege des Türstehers gefunden'];
  const options = Object.assign(
    {},
    ...sectionsOf(files, (doc) => doc.tls?.options).filter(isObject),
  );
  const findings = [];
  for (const [name, router] of routers) {
    if (!isObject(router)) {
      findings.push(`Weg ${name}: unlesbar`);
      continue;
    }
    if (!boundRule(router.rule)) {
      findings.push(
        `Weg ${name}: Regel ohne Host-Regel aus FLOVU_PUBLIC_HOST oder FLOVU_OPERATOR_HOST (${HOST_RULE} && …)`,
      );
    }
    if (entryPointsOf(router).every((entryPoint) => entryPoint === 'web')) continue;
    findings.push(...tlsFindings(name, router.tls, options));
  }
  return findings;
}

const restOf = (rule, pattern) => {
  const rest = typeof rule === 'string' ? pattern.exec(rule.trim())?.[1] : undefined;
  return rest === undefined ? undefined : withoutOuterParens(rest.trim());
};
const API_RULE = 'Path(`/api`) || PathPrefix(`/api/`)';
// Jede Schreibweise, unter der das Programm /api/operator sähe: Groß- und Kleinschreibung, mehrfache Schrägstriche,
// angehängte Zeichen (`;…`, `…x`). Traefik vergleicht den entschlüsselten Pfad, kodierte Zeichen fallen also mit.
const OPERATOR_API_RULE = 'PathRegexp(`(?i)^/+api/+operator`)';
// Eine Erlaubnisliste, auf die kein Absender passt: Traefik antwortet 403.
const NOBODY = ['255.255.255.255/32'];
const ALL_PATHS = 'PathPrefix(`/`)';
const RESTAURANT_LIMITS = ['limit-general', 'limit-printer'];

/**
 * Wege des Betreiber-Bereichs (ADR 0071 Punkt 1) in den dynamischen Einstellungen des Server-Türstehers: unter
 * FLOVU_OPERATOR_HOST ein HTTPS-Weg zum Programm mit HSTS und eigenem Bremstopf, auf Port 80 Umleitung und
 * Ablehnung von /api wie bei den Restaurants; kein Weg der Restaurants im Topf des Betreiber-Bereichs; unter
 * FLOVU_PUBLIC_HOST endet /api/operator im leeren Dienst des Türstehers.
 */
export function operatorRouteFindings(files) {
  const routers = sectionsOf(files, (doc) => doc.http?.routers)
    .filter(isObject)
    .flatMap((routers) => Object.entries(routers))
    .filter(([, router]) => isObject(router));
  const middlewares = Object.assign(
    {},
    ...sectionsOf(files, (doc) => doc.http?.middlewares).filter(isObject),
  );
  const findings = [];
  const on = (router, entryPoint) => entryPointsOf(router).includes(entryPoint);
  const uses = (router) => listOf(router.middlewares).map(String);
  const operatorRouters = routers.filter(([, router]) => boundToOperator(router.rule));

  for (const [name, router] of routers) {
    if (operatorRouters.some(([other]) => other === name)) continue;
    if (uses(router).includes('limit-operator')) {
      findings.push(`Weg ${name}: Bremstopf limit-operator gehört dem Betreiber-Bereich`);
    }
  }

  const https = operatorRouters.filter(
    ([, router]) =>
      on(router, 'websecure') &&
      router.service === 'fluvo' &&
      restOf(router.rule, OPERATOR_BOUND_RULE) === ALL_PATHS,
  );
  if (https.length === 0) {
    findings.push(
      `kein HTTPS-Weg unter FLOVU_OPERATOR_HOST zum Programm (${ALL_PATHS}, Dienst fluvo)`,
    );
  }
  for (const [name, router] of operatorRouters.filter(([, r]) => on(r, 'websecure'))) {
    const used = uses(router);
    if (!used.includes('hsts')) findings.push(`Weg ${name}: ohne hsts`);
    if (!used.includes('limit-operator')) {
      findings.push(`Weg ${name}: ohne eigenen Bremstopf limit-operator`);
    }
    for (const limit of RESTAURANT_LIMITS.filter((l) => used.includes(l))) {
      findings.push(`Weg ${name}: Bremstopf ${limit} gehört den Restaurants`);
    }
  }

  const plain = (rest, middleware) =>
    operatorRouters.some(
      ([, router]) =>
        on(router, 'web') &&
        router.service === 'noop@internal' &&
        restOf(router.rule, OPERATOR_BOUND_RULE) === rest &&
        uses(router).join(',') === middleware,
    );
  if (!plain(ALL_PATHS, 'to-https')) {
    findings.push('Klartext unter FLOVU_OPERATOR_HOST wird nicht auf HTTPS umgeleitet (to-https)');
  }
  if (!plain(API_RULE, 'reject-plaintext')) {
    findings.push(
      '/api ohne HTTPS unter FLOVU_OPERATOR_HOST wird nicht abgelehnt (reject-plaintext)',
    );
  }

  const limit = middlewares['limit-operator'];
  if (!isObject(limit) || !isObject(limit.rateLimit)) {
    findings.push('Bremstopf limit-operator fehlt');
  } else if (String(limit.rateLimit.sourceCriterion?.ipStrategy?.ipv6Subnet ?? '') !== '64') {
    findings.push('Bremstopf limit-operator kürzt IPv6 nicht auf /64');
  }

  const blocks = routers.filter(
    ([, router]) =>
      on(router, 'websecure') &&
      router.service === 'noop@internal' &&
      restOf(router.rule, BOUND_RULE) === OPERATOR_API_RULE,
  );
  if (blocks.length === 0) {
    findings.push(
      `unter FLOVU_PUBLIC_HOST endet /api/operator nicht im leeren Dienst des Türstehers (noop@internal, Regel ${OPERATOR_API_RULE})`,
    );
  }
  // Der leere Dienst allein antwortet 418 und verlässt sich darauf, dass nichts weiterreicht; die Sperre lehnt selbst
  // ab (403).
  for (const [name, router] of blocks) {
    if (!uses(router).includes('reject-operator-path')) {
      findings.push(`Weg ${name}: sperrt /api/operator ohne die Ablehnung reject-operator-path`);
    }
  }
  const reject = middlewares['reject-operator-path'];
  const range =
    isObject(reject) && isObject(reject.ipAllowList) ? listOf(reject.ipAllowList.sourceRange) : [];
  if (range.map(String).join(',') !== NOBODY.join(',')) {
    findings.push(
      `Ablehnung reject-operator-path fehlt oder lässt Absender durch (erwartet ipAllowList ${NOBODY.join(', ')})`,
    );
  }
  // Ohne Angabe ordnet Traefik nach der Länge der Regel. Hinge die Sperre daran, ginge ihr ein späterer allgemeiner Weg
  // mit längerer Regel vor. Deshalb trägt die Sperre als einziger Weg unter dem Restaurant-Namen eine feste Priorität:
  // über jedem Restaurant-Weg und unter den Betreiber-Wegen, denn in der geteilten Datei fehlt ihr die Host-Regel, und
  // dort sperrte sie sonst auch den Betreiber-Namen.
  const blockNames = new Set(blocks.map(([name]) => name));
  for (const [name, router] of routers) {
    if (blockNames.has(name)) continue;
    if (restOf(router.rule, BOUND_RULE) !== undefined && router.priority !== undefined) {
      findings.push(
        `Weg ${name}: ausdrückliche Priorität unter FLOVU_PUBLIC_HOST könnte die Sperre von /api/operator überstimmen`,
      );
    }
  }
  const restaurantRouters = routers.filter(
    ([name, router]) =>
      !blockNames.has(name) &&
      on(router, 'websecure') &&
      restOf(router.rule, BOUND_RULE) !== undefined,
  );
  const operatorHttps = operatorRouters.filter(([, router]) => on(router, 'websecure'));
  for (const [name, router] of blocks) {
    const own = explicitPriority(router);
    if (own === undefined) {
      findings.push(
        `Weg ${name}: ohne feste Priorität; die Sperre von /api/operator hinge an der Länge ihrer Regel`,
      );
      continue;
    }
    for (const [other, restaurant] of restaurantRouters) {
      const theirs = effectivePriority(restaurant);
      if (!(own > theirs)) {
        findings.push(`Weg ${name}: Priorität ${own} nicht über Weg ${other} (${theirs})`);
      }
    }
    for (const [other, operator] of operatorHttps) {
      const theirs = effectivePriority(operator);
      if (!(own < theirs)) {
        findings.push(
          `Weg ${name}: Priorität ${own} nicht unter Betreiber-Weg ${other} (${theirs})`,
        );
      }
    }
  }
  findings.push(...operatorAllowFindings(files, routers, middlewares));
  return findings;
}

// Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11), Text der Definition ohne die Einrückung ihres
// Namens. Die Einträge kommen nur aus FLOVU_OPERATOR_ALLOW, jeder in Anführungszeichen, ohne Vorgabe im Template: Ein
// leerer oder ungültiger Wert legt den Weg still, statt ihn zu öffnen. Ein Eintrag mit anderen Zeichen als denen einer
// CIDR wird im Template durch 255.255.255.255/32 ersetzt, auf den kein Absender passt — der einzige feste Eintrag: So
// bricht ein Wert, der an den Skripten vorbeikommt, nie die YAML-Datei; zu ist nur der Platz des ersetzten Eintrags,
// die übrigen gelten weiter. Kein ipStrategy, es zählt die Socket-Adresse.
const OPERATOR_ALLOW = 'operator-allow';
const OPERATOR_ALLOW_TEMPLATE = [
  'operator-allow:',
  '  ipAllowList:',
  '    sourceRange:',
  '      #{{ range splitList "," (env "FLOVU_OPERATOR_ALLOW") }}',
  `      - '{{ if regexMatch "^[0-9a-fA-F.:/]+$" . }}{{ . }}{{ else }}255.255.255.255/32{{ end }}'`,
  '      #{{ end }}',
];

function operatorAllowDefinitions(files) {
  const blocks = [];
  for (const text of Object.values(files)) {
    const lines = text
      .split(/\r?\n/)
      .map(withoutComment)
      .filter((line) => line.trim() !== '');
    lines.forEach((line, index) => {
      const head = /^(\s*)operator-allow\s*:\s*$/.exec(line);
      if (head === null) return;
      const indent = head[1].length;
      const block = [line.slice(indent)];
      for (const next of lines.slice(index + 1)) {
        if (next.length - next.trimStart().length <= indent) break;
        block.push(next.slice(indent));
      }
      blocks.push(block);
    });
  }
  return blocks;
}

function operatorAllowFindings(files, routers, middlewares) {
  const findings = [];
  const uses = (router) => listOf(router.middlewares).map(String);
  // Ohne Angabe gilt ein Weg auf allen Eingängen, also auch auf HTTPS.
  const https = (router) =>
    router.entryPoints === undefined ||
    router.entryPoints === null ||
    entryPointsOf(router).includes('websecure');
  const onOperatorName = (router) =>
    typeof router.rule === 'string' && router.rule.includes('FLOVU_OPERATOR_HOST');
  const guarded = routers.filter(([, router]) => https(router) && onOperatorName(router));

  for (const [name, router] of routers) {
    const used = uses(router);
    if (guarded.some(([other]) => other === name)) {
      if (!used.includes(OPERATOR_ALLOW)) {
        findings.push(
          `Weg ${name}: HTTPS unter FLOVU_OPERATOR_HOST ohne Erlaubnisliste ${OPERATOR_ALLOW}`,
        );
      } else if (
        used.includes('limit-operator') &&
        used.indexOf(OPERATOR_ALLOW) > used.indexOf('limit-operator')
      ) {
        findings.push(
          `Weg ${name}: ${OPERATOR_ALLOW} erst nach limit-operator; die Liste gehört davor`,
        );
      }
    } else if (used.includes(OPERATOR_ALLOW)) {
      findings.push(
        `Weg ${name}: trägt ${OPERATOR_ALLOW}, die gehört nur an die HTTPS-Wege unter FLOVU_OPERATOR_HOST`,
      );
    }
  }

  // Ein HTTPS-Weg ohne Bindung an den Restaurant-Namen trifft auch den Betreiber-Namen; mit höherer Priorität ginge er
  // dem Betreiber-Weg und damit der Liste vor.
  const lowest = Math.min(...guarded.map(([, router]) => effectivePriority(router)));
  for (const [name, router] of routers) {
    if (!https(router) || onOperatorName(router) || boundTo(router.rule, HOST_RULE, BOUND_RULE))
      continue;
    if (effectivePriority(router) >= lowest) {
      findings.push(
        `Weg ${name}: ohne Host-Regel und mit Priorität ab ${lowest}; träfe den Namen aus FLOVU_OPERATOR_HOST ohne ${OPERATOR_ALLOW}`,
      );
    }
  }

  const definitions = operatorAllowDefinitions(files);
  if (definitions.length !== 1 || !isObject(middlewares[OPERATOR_ALLOW])) {
    findings.push(
      `Erlaubnisliste ${OPERATOR_ALLOW}: ${definitions.length === 0 ? 'fehlt' : `${definitions.length}-mal definiert, erwartet genau einmal`} (unter http.middlewares)`,
    );
  }
  for (const block of definitions) {
    const text = block.join('\n');
    if (/\bipStrategy\b/.test(text)) {
      findings.push(
        `Erlaubnisliste ${OPERATOR_ALLOW}: ipStrategy gesetzt; es zählt nur die Socket-Adresse (ADR 0061 Punkt 2)`,
      );
    }
    if (text !== OPERATOR_ALLOW_TEMPLATE.join('\n')) {
      findings.push(
        `Erlaubnisliste ${OPERATOR_ALLOW}: Einträge nicht genau aus FLOVU_OPERATOR_ALLOW per Template (keine feste Adresse, keine Vorgabe, jeder Eintrag in Anführungszeichen, Zeichenprüfung mit Ersatz 255.255.255.255/32)`,
      );
    }
  }
  return findings;
}

/**
 * Traefik setzt Templates in der ganzen Datei ein, auch in Kommentaren: Ein `{{` im Kommentar wäre ein Befehl, und ein
 * ungültiger verwirft die ganze Datei samt den Wegen der Restaurants. Erlaubt ist `{{` nur in Werten und als
 * Template-Befehl direkt hinter einem `#` am Zeilenanfang. Der Befund nennt nur die Datei.
 */
export function templateCommentFindings(files) {
  const findings = [];
  for (const [path, text] of Object.entries(files)) {
    const bad = text.split(/\r?\n/).some((line) => {
      const comment = /(^|\s)#(.*)$/.exec(line);
      if (comment === null) return false;
      if (/^\s*#\{\{/.test(line)) return false;
      return comment[2].includes('{{');
    });
    if (bad) findings.push(`${path}: {{ in einem Kommentar (Traefik setzt dort ein)`);
  }
  return findings;
}

// Eine Priorität, die Traefik als ganze Zahl annimmt; alles andere zählt als fehlend.
function explicitPriority(router) {
  if (router.priority === undefined || router.priority === null) return undefined;
  const text = String(router.priority).trim();
  return /^\d{1,9}$/.test(text) ? Number(text) : undefined;
}

// Ohne Angabe die Länge der Regel (Traefik v3).
const effectivePriority = (router) =>
  explicitPriority(router) ?? (typeof router.rule === 'string' ? router.rule.length : 0);

// Fest eingetragene Rechnernamen: in Host-, HostSNI- und HostRegexp-Regeln, in Zertifikats-Domains, als Wert
// von FLOVU_PUBLIC_HOST (Compose oder Umgebungsdatei) und in extra_hosts. Erlaubt sind nur Verweise auf die
// Einstellung.
const RULE_HOSTS = /\bHost(?:SNI|Regexp)?\(\s*`([^`]*)`/g;
const CERT_DOMAIN = /^\s*(?:-\s*)?(?:main|sans)\s*:\s*(.*)$/;
const LIST_VALUE = /^\s*-\s*\S/;
const PUBLIC_HOST_VALUE = /^\s*(?:-\s*)?['"]?FLOVU_(?:PUBLIC|OPERATOR)_HOST['"]?\s*[:=]\s*(.*)$/;
const hasTemplate = (text) => [...HOST_TEMPLATES].some((template) => text.includes(template));
const EXTRA_HOST =
  /^\s*-\s*['"]?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\.?[:=](?:\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-f:]+\]?)['"]?\s*$/i;

const isReference = (value) => /^['"]?\$/.test(value.trim());

/** Rechnernamen, die fest in einer Datei unter deploy/ stehen ({ Pfad: Text }); der Befund nennt nur die Datei. */
export function hostNameFindings(files) {
  const findings = [];
  for (const [path, text] of Object.entries(files)) {
    let found = false;
    let inSans = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = withoutComment(raw);
      if (line.trim() === '') continue;
      for (const [, host] of line.matchAll(RULE_HOSTS)) {
        if (!HOST_TEMPLATES.has(host.trim())) found = true;
      }
      const domain = CERT_DOMAIN.exec(line);
      if (domain !== null) {
        const value = domain[1].trim();
        inSans = value === '';
        if (value !== '' && !hasTemplate(value)) found = true;
      } else if (inSans && LIST_VALUE.test(line)) {
        if (!hasTemplate(line)) found = true;
      } else {
        inSans = false;
      }
      const value = PUBLIC_HOST_VALUE.exec(line)?.[1]?.trim();
      if (value !== undefined && value !== '' && !isReference(value)) found = true;
      if (EXTRA_HOST.test(line)) found = true;
    }
    if (found) {
      findings.push(
        `${path}: fest eingetragener Rechnername (nur aus FLOVU_PUBLIC_HOST oder FLOVU_OPERATOR_HOST)`,
      );
    }
  }
  return findings;
}

// Die Bindung an die Domain aus dem Text nehmen: Host-Regel vor dem Rest, Zertifikatsstelle an den Wegen, die
// TLS-Einstellungen. Übrig bleibt, was in der geteilten Datei steht — ohne Kommentare und Leerzeilen.
function withoutDomainBinding(text) {
  const lines = text
    .split(/\r?\n/)
    .map(withoutComment)
    .filter((line) => line.trim() !== '');
  const out = [];
  let inTopLevelTls = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line)) inTopLevelTls = /^tls\s*:/.test(line);
    if (inTopLevelTls) continue;
    const rule = /^(\s*rule:\s*')(.*)'$/.exec(line);
    const rest = rule === null ? undefined : BOUND_RULE.exec(rule[2])?.[1];
    if (rule !== null && rest !== undefined) {
      out.push(`${rule[1]}${withoutOuterParens(rest)}'`);
      continue;
    }
    const tls = /^(\s*)tls:$/.exec(line);
    const resolver = new RegExp(`^${tls?.[1] ?? ''}\\s+certResolver:\\s*${CERT_RESOLVER}$`);
    if (tls !== null && resolver.test(lines[i + 1] ?? '')) {
      out.push(`${tls[1]}tls: {}`);
      i += 1;
      continue;
    }
    out.push(line);
  }
  return out;
}

/**
 * Wege des Server-Türstehers gegen die geteilten aus deploy/proxy: bis auf die Bindung an die Domain gleich.
 * Der Befund nennt die erste abweichende Zeile, gezählt ohne Kommentare und Leerzeilen.
 */
export function serverDynamicFindings(serverText, sharedText) {
  const own = withoutDomainBinding(serverText);
  const shared = withoutDomainBinding(sharedText);
  const length = Math.max(own.length, shared.length);
  for (let i = 0; i < length; i += 1) {
    if (own[i] !== shared[i]) {
      return [`Wege des Servers weichen ab Zeile ${i + 1} (ohne Kommentare) von deploy/proxy ab`];
    }
  }
  return [];
}
