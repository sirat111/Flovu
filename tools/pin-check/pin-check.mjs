// Welche Fassung eines fremden Images gilt, steht im Dockerfile und in den Compose-Dateien — dort, wo Dependabot
// sie liest (.github/dependabot.yml). Die Prüfwerkzeuge fragen hier danach, statt sie ein zweites Mal zu führen.
// Kein Docker, kein Netz.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const WORKFLOWS = '.github/workflows';
const LOCAL_COMPOSE = 'docker-compose.yml';
export const SERVER_COMPOSE = 'deploy/server/compose.yml';
const GUIDE = 'docs/entwicklung.md, „Fremde Images erneuern“';

// Tag und Digest: Der Tag sagt, welche Fassung es ist, der Digest hält sie fest.
const PINNED = /^[a-z0-9][a-z0-9./_-]*:[A-Za-z0-9_][A-Za-z0-9_.-]*@sha256:[0-9a-f]{64}$/;
/** @param {string | undefined} image */
const pinnedOnly = (image) => (image !== undefined && PINNED.test(image) ? image : undefined);

/**
 * Alle Dateien, in denen fremde Images stehen, als Pfad → Text.
 * @param {string} root
 */
export function readImageFiles(root) {
  const workflows = readdirSync(join(root, WORKFLOWS))
    .filter((file) => /\.ya?ml$/.test(file))
    .sort()
    .map((file) => `${WORKFLOWS}/${file}`);
  const paths = ['Dockerfile', LOCAL_COMPOSE, SERVER_COMPOSE, ...workflows];
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

/**
 * Das fremde Image, auf dem eine Bau-Stufe am Ende aufbaut — nur mit Tag und Digest.
 * @param {string} text
 * @param {string} stage
 */
export function dockerfileImage(text, stage) {
  const bases = new Map(
    [...text.matchAll(/^FROM\s+(\S+)\s+AS\s+(\S+)\s*$/gim)].map(([, base, name]) => [name, base]),
  );
  let image = stage;
  for (let step = 0; step < bases.size && bases.has(image); step += 1)
    image = /** @type {string} */ (bases.get(image));
  return pinnedOnly(image);
}

/**
 * Das Image eines Dienstes in einer Compose-Datei — nur mit Tag und Digest.
 * @param {string} text
 * @param {string} service
 */
export function composeImage(text, service) {
  let section;
  let current;
  for (const line of text.split(/\r?\n/)) {
    section = /^([\w-]+):/.exec(line)?.[1] ?? section;
    if (section !== 'services') continue;
    current = /^ {2}([\w-]+):/.exec(line)?.[1] ?? current;
    const image = /^ {4}image:\s*(\S+)/.exec(line)?.[1];
    if (current === service && image !== undefined) return pinnedOnly(image);
  }
  return undefined;
}

/**
 * Die festgeschriebenen Images des Repos, jedes aus der Datei, in der Dependabot es liest.
 * @param {string} root
 */
export function readPins(root) {
  const files = readImageFiles(root);
  return {
    node: dockerfileImage(files.Dockerfile, 'app'),
    postgis: composeImage(files[LOCAL_COMPOSE], 'db'),
    traefik: composeImage(files[SERVER_COMPOSE], 'proxy'),
  };
}

/**
 * Jede Stelle, an der ein anderes Datenbank-Image steht als in docker-compose.yml. Server, Sicherung, Probe und CI
 * brauchen dieselbe Fassung; Dependabot ändert aber nur die Compose-Dateien. `files`: Pfad → Text.
 * @param {Record<string, string>} files
 */
export function databaseImageFindings(files) {
  const expected = composeImage(files[LOCAL_COMPOSE] ?? '', 'db');
  if (expected === undefined) {
    return [`${LOCAL_COMPOSE}: Datenbank-Image nicht mit Tag und Digest festgeschrieben`];
  }
  return Object.entries(files).flatMap(([path, text]) =>
    text.split(/\r?\n/).flatMap((line, index) => {
      if (/^\s*#/.test(line)) return [];
      return [...line.matchAll(/postgis\/postgis[^\s'"]*/g)]
        .filter(([image]) => image !== expected)
        .map(
          ([image]) =>
            `${path}:${index + 1}: ${image}, aber ${LOCAL_COMPOSE} nennt ${expected} — von Hand nachziehen (${GUIDE})`,
        );
    }),
  );
}
