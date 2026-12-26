// Die Bash, mit der Werkzeuge und Tests deploy/server/deploy.sh und rollback.sh starten.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, win32 } from 'node:path';

// Schreibweise mit Schrägstrich: Git-Bash unter Windows versteht `C:/…`, Linux ändert sich nicht.
export const posix = (path) => path.replaceAll('\\', '/');

// Unter Windows liegt unter dem Namen `bash` oft die WSL-Bash vorn im Suchpfad; gemeint ist die Bash von
// Git. Ihr Ort folgt aus `git --exec-path` (…/Git/mingw64/libexec/git-core → …/Git/usr/bin/bash.exe).
export function findBash() {
  if (process.platform !== 'win32') return 'bash';
  const execPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const gitRoot = join(execPath, '..', '..', '..');
  for (const candidate of [
    join(gitRoot, 'usr', 'bin', 'bash.exe'),
    join(gitRoot, 'bin', 'bash.exe'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('Git-Bash nicht gefunden.');
}

// Suchpfad für die Skripte und die falschen Programme: zuerst die eigenen Ordner, unter Windows danach der
// Ordner der Git-Bash. Sonst startet `#!/usr/bin/env bash` aus PowerShell die WSL-Bash aus System32.
export function scriptSearchPath({
  platform = process.platform,
  bash = findBash(),
  first = [],
  base = process.env[
    Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  ] ?? '',
} = {}) {
  const windows = platform === 'win32';
  const gitBash = windows ? [win32.dirname(bash)] : [];
  return [...first, ...gitBash, base].filter((part) => part !== '').join(windows ? ';' : ':');
}
