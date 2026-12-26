// Ruft die Docker-Kommandozeile ohne Shell auf und liefert Exit-Code, stdout und stderr.
import { spawn } from 'node:child_process';

// Ein Image-Name, Netz- oder Containername darf nicht mit `-` beginnen, sonst läse Docker ihn als Option.
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/;

/**
 * @typedef {{ code: number | null, stdout: string, stderr: string }} DockerResult
 * @param {unknown} value
 * @param {string} what
 */
export function assertReference(value, what) {
  if (typeof value !== 'string' || !REFERENCE.test(value)) {
    throw new Error(`Ungültiger Wert für ${what}.`);
  }
  return value;
}

/** Ein Docker-Aufruf hat seine Frist überschritten; die Meldung nennt nur den Befehl. */
export class DockerTimeout extends Error {
  /**
   * @param {string} command
   * @param {number} timeoutMs
   */
  constructor(command, timeoutMs) {
    super(`docker ${command} nach ${Math.round(timeoutMs / 1000)} s`);
    this.name = 'DockerTimeout';
  }
}

/**
 * Die Umgebung ohne DOCKER_*-Werte: Sie könnten Docker an einen fremden Rechner, eine fremde
 * Konfiguration oder einen fremden Kontext lenken. Docker nimmt dann den Standard dieses Rechners.
 * @param {NodeJS.ProcessEnv} env
 */
export function withoutDockerOverrides(env) {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith('DOCKER_')),
  );
}

/**
 * @param {string[]} args
 * @param {{ timeoutMs?: number, env?: NodeJS.ProcessEnv }} [options]
 * @returns {Promise<DockerResult>}
 */
export function docker(
  args,
  { timeoutMs = 120_000, env = withoutDockerOverrides(process.env) } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new DockerTimeout(args[0], timeoutMs));
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}
