// Gemeinsamer Zugang zur Retell-API für alle Werkzeuge in retell-ai/.
// Der Schlüssel kommt nur aus der Umgebungsvariable RETELL_API_KEY und wird nie ausgegeben.
// Unter Windows liegt er als Benutzer-Variable vor; die Werkzeuge lesen ihn notfalls dort nach.
import { execFileSync } from 'node:child_process';

function readKey() {
  if (process.env.RETELL_API_KEY) return process.env.RETELL_API_KEY;
  if (process.platform === 'win32') {
    const value = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', '[Environment]::GetEnvironmentVariable("RETELL_API_KEY","User")'],
      { encoding: 'utf8' },
    ).trim();
    if (value) return value;
  }
  process.stderr.write('RETELL_API_KEY fehlt (Benutzer-Umgebungsvariable setzen).\n');
  process.exit(1);
}

const KEY = readKey();
export const API = 'https://api.retellai.com';

export async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  // Fehlertext der API kann Eingaben spiegeln, aber nie den Schlüssel.
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 2000)}`);
  return text ? JSON.parse(text) : null;
}

export const out = (s) => process.stdout.write(s + '\n');

export function listOf(data) {
  if (Array.isArray(data)) return data;
  return data?.items || data?.test_runs || data?.data || [];
}
