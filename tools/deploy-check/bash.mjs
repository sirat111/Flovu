// Die Bash, mit der Werkzeuge und Tests deploy/server/deploy.sh und rollback.sh starten.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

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
