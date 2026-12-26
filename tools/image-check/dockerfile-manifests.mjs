// Gleicht die Workspace-Pakete mit den Manifest-Kopien im Dockerfile ab. Fehlt eine Kopie, bleibt der Bau
// grün, aber das Paket fehlt in der Installation des Images und sein Symlink zeigt ins Leere — deshalb
// prüft ein Einheitstest das, nicht erst der Bau.

/**
 * Die Muster unter `packages:` in pnpm-workspace.yaml (Kommentare und weitere Schlüssel übersprungen).
 * @param {string} yaml
 */
export function workspacePatterns(yaml) {
  const patterns = [];
  let inPackages = false;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+(['"]?)([^'"#\s]+)\1\s*(?:#.*)?$/.exec(line);
    if (item) patterns.push(item[2]);
  }
  return patterns;
}

/**
 * Paketordner, deren `package.json` keine COPY-Zeile im Dockerfile hat.
 * @param {string} dockerfile
 * @param {string[]} packageDirs
 */
export function findMissingManifestCopies(dockerfile, packageDirs) {
  const copied = new Set();
  for (const line of dockerfile.split(/\r?\n/)) {
    const words = line.trim().split(/\s+/);
    if (words[0] !== 'COPY') continue;
    for (const word of words.slice(1, -1)) {
      if (word.endsWith('/package.json')) copied.add(word.slice(0, -'/package.json'.length));
    }
  }
  return packageDirs.filter((dir) => !copied.has(dir));
}
