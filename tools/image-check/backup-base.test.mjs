import { describe, expect, it } from 'vitest';
import {
  BACKUP_OUTSIDE_APP,
  historyAboveBase,
  historyFindings,
  outsideAppChanges,
  parseFileEntries,
} from './image-check.mjs';

// Das Ziel `backup` baut auf dem PostGIS-Image auf (ADR 0062 D6). Dessen eigener Bau-Verlauf und seine
// Dateien sind nicht Teil der Prüfung; bewertet wird nur, was der eigene Bau darüber legt.

describe('historyAboveBase', () => {
  // Verlauf wie `docker history` ihn liefert: jüngster Schritt zuerst.
  const base = [
    'CMD ["postgres"]',
    'ENV PGDATA=/var/lib/postgresql/data',
    "RUN /bin/sh -c set -eux; key='B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8'; export GNUPGHOME",
  ];
  const own = ['CMD ["serve"]', 'USER postgres', 'COPY /app /app # buildkit'];

  it('returns only the steps the own build put on top of the base image, newest first', () => {
    expect(historyAboveBase([...own, ...base], base)).toEqual(own);
  });

  it('keeps assignments of the base image out of the findings, but not those of the own build', () => {
    const clean = historyFindings(historyAboveBase([...own, ...base], base), {});
    expect(clean.assigned).toEqual([]);
    const withSecret = ['ENV PGPASSWORD=x', ...own];
    const found = historyFindings(historyAboveBase([...withSecret, ...base], base), {});
    expect(found.assigned).toEqual(['PGPASSWORD']);
  });

  it('refuses a history that does not end with the history of the base image', () => {
    const other = [...base.slice(0, -1), 'RUN /bin/sh -c echo other'];
    expect(() => historyAboveBase([...own, ...other], base)).toThrow();
  });

  it('refuses an empty base history and an image without own steps', () => {
    expect(() => historyAboveBase(own, [])).toThrow();
    expect(() => historyAboveBase(base, base)).toThrow();
    expect(() => historyAboveBase(base.slice(1), base)).toThrow();
  });
});

const entry = (path, meta) => `${meta} ${path}`;
const listing = (entries) => `${entries.join('\0')}\0`;
const parse = (pairs) => parseFileEntries(listing(pairs.map(([path, meta]) => entry(path, meta))));

// Auszug aus dem PostGIS-Basis-Image: Programme, Paket-Buchhaltung, Paketquelle.
const BASE = [
  ['/usr/local/bin/docker-entrypoint.sh', 'f 755 root root 12000 1700000000.0'],
  ['/usr/lib/postgresql/17/bin/pg_dump', 'f 755 root root 500000 1700000000.0'],
  ['/usr/share/doc', 'd 755 root root 4096 1700000000.0'],
  ['/var/lib/dpkg/status', 'f 644 root root 214561 1700000000.0'],
  ['/var/lib/dpkg/status-old', 'f 644 root root 214664 1700000000.0'],
  ['/var/lib/dpkg/lock', 'f 640 root root 0 1700000000.0'],
  ['/var/lib/dpkg/triggers/Lock', 'f 600 root root 0 1700000000.0'],
  ['/var/lib/apt/extended_states', 'f 644 root root 13100 1700000000.0'],
  ['/var/log/apt/eipp.log.xz', 'f 644 root root 10708 1700000000.0'],
  ['/var/log/apt/history.log', 'f 644 root root 7701 1700000000.0'],
  ['/var/log/apt/term.log', 'f 640 root adm 45229 1700000000.0'],
  ['/var/log/dpkg.log', 'f 644 root root 74029 1700000000.0'],
  ['/etc/apt/sources.list.d/pgdg.list', 'f 644 root root 124 1700000000.0'],
];

// Was der Bau des Ziels `backup` hinzufügt und ändert, wie es das gebaute Image zeigt.
const ADDED = [
  ['/usr/local/bin/node', 'f 755 root root 126891984 1800000000.0'],
  ['/backups', 'd 700 postgres postgres 4096 1800000000.0'],
  ['/usr/bin/age', 'f 755 root root 3792120 1800000000.0'],
  ['/usr/bin/age-keygen', 'f 755 root root 2371480 1800000000.0'],
  ['/usr/share/doc/age', 'd 755 root root 4096 1800000000.0'],
  ['/usr/share/doc/age/copyright', 'f 644 root root 4645 1800000000.0'],
  ['/var/lib/dpkg/info/age.list', 'f 644 root root 308 1800000000.0'],
  ['/var/lib/dpkg/info/age.md5sums', 'f 644 root root 442 1800000000.0'],
];
// Die Paket-Buchhaltung unter /var bekommt neuen Inhalt; die Paketquelle von PostgreSQL ist entfernt.
const afterInstall = (pairs) =>
  pairs
    .filter(([path]) => path !== '/etc/apt/sources.list.d/pgdg.list')
    .map(([path, meta]) =>
      path.startsWith('/var/')
        ? [path, meta.replace(/ \d+ [\d.]+$/, ' 999 1800000000.0')]
        : [path, meta],
    );
const IMAGE = [...afterInstall(BASE), ...ADDED];

const changes = (image, base = BASE) =>
  outsideAppChanges(parse(base), parse(image), BACKUP_OUTSIDE_APP);

describe('outsideAppChanges for target backup', () => {
  it('accepts node, the backup folder, the age package and the removed package source', () => {
    expect(changes(IMAGE)).toEqual([]);
  });

  it('names a file of another package as new', () => {
    const image = [
      ...IMAGE,
      ['/usr/bin/curl', 'f 755 root root 1000 1800000000.0'],
      ['/var/lib/dpkg/info/curl.list', 'f 644 root root 10 1800000000.0'],
    ];
    expect(changes(image)).toEqual([
      { path: '/usr/bin/curl', change: 'neu' },
      { path: '/var/lib/dpkg/info/curl.list', change: 'neu' },
    ]);
  });

  // Ein für alle beschreibbarer Sicherungsordner oder ein Node, das dem Nutzer des Containers gehört,
  // ist nicht das erwartete Ergebnis des Baus.
  it('names an expected new entry with other type, mode, owner or group', () => {
    const image = IMAGE.map(([path, meta]) => {
      if (path === '/backups') return [path, 'd 777 postgres postgres 4096 1800000000.0'];
      if (path === '/usr/local/bin/node') return [path, 'f 755 postgres root 1 1800000000.0'];
      if (path === '/usr/bin/age') return [path, 'l 777 root root 9 1800000000.0'];
      return [path, meta];
    });
    expect(changes(image)).toEqual([
      { path: '/usr/local/bin/node', change: 'abweichend' },
      { path: '/backups', change: 'abweichend' },
      { path: '/usr/bin/age', change: 'abweichend' },
    ]);
  });

  it('names a missing expected entry', () => {
    const image = IMAGE.filter(([path]) => path !== '/usr/local/bin/node');
    expect(changes(image)).toEqual([{ path: '/usr/local/bin/node', change: 'fehlt' }]);
  });

  it('accepts new content of the package records, but not new rights or owners', () => {
    const image = IMAGE.map(([path, meta]) =>
      path === '/var/lib/dpkg/status' ? [path, 'f 666 root root 999 1800000000.0'] : [path, meta],
    );
    expect(changes(image)).toEqual([{ path: '/var/lib/dpkg/status', change: 'geändert' }]);
  });

  it('names a changed program of the base image', () => {
    const image = IMAGE.map(([path, meta]) =>
      path === '/usr/lib/postgresql/17/bin/pg_dump'
        ? [path, 'f 755 root root 1 1800000000.0']
        : [path, meta],
    );
    expect(changes(image)).toEqual([
      { path: '/usr/lib/postgresql/17/bin/pg_dump', change: 'geändert' },
    ]);
  });

  it('names an unexpectedly removed file, but not the removed package source', () => {
    const image = IMAGE.filter(([path]) => path !== '/usr/local/bin/docker-entrypoint.sh');
    expect(changes(image)).toEqual([
      { path: '/usr/local/bin/docker-entrypoint.sh', change: 'entfernt' },
    ]);
  });

  it('names a package source that is still there', () => {
    const image = [...IMAGE, BASE.find(([path]) => path === '/etc/apt/sources.list.d/pgdg.list')];
    expect(changes(image)).toEqual([
      { path: '/etc/apt/sources.list.d/pgdg.list', change: 'nicht entfernt' },
    ]);
  });
});
