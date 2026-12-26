// TLS vor dem Server des Ende-zu-Ende-Laufs, nur für WebKit: Die Sitzungs-Cookies sind `Secure`, und anders als Chromium
// nimmt WebKit sie über `http://127.0.0.1` nicht an. Der Server selbst bleibt Klartext auf Loopback, denn nur dort gelten
// die weiten Anfragebremsen des Laufs (`FLOVU_THROTTLE_PROFILE`). Durchgereicht werden die Bytes, wie sie sind.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:tls';

const LOOPBACK = '127.0.0.1';

/** Ein Zertifikat nur für diesen Lauf, gültig einen Tag. Die Dateien sind weg, bevor der erste Test beginnt. */
export function throwawayCertificate() {
  const folder = mkdtempSync(join(tmpdir(), 'flovu-e2e-tls-'));
  const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
  const newKey = [
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-keyout',
    key,
  ];
  const name = ['-subj', `/CN=${LOOPBACK}`, '-addext', `subjectAltName=IP:${LOOPBACK}`];
  try {
    execFileSync('openssl', ['req', '-x509', '-days', '1', ...newKey, '-out', cert, ...name], {
      stdio: 'pipe',
    });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(
      'Das Programm `openssl` fehlt. Unter Windows bringt es die Git-Bash mit: den Lauf dort starten.',
      {
        cause: error,
      },
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Nimmt TLS an und reicht den Klartext an `targetPort` auf demselben Rechner weiter.
 * @param {{ key: Buffer, cert: Buffer }} certificate
 * @param {number} targetPort
 */
export function tlsFront(certificate, targetPort) {
  return createServer(certificate, (browser) => {
    const server = connect(targetPort, LOOPBACK);
    // Bricht eine Seite ab, endet auch die andere; der Test sieht dann den Abbruch und keinen Hänger.
    browser.on('error', () => server.destroy());
    server.on('error', () => browser.destroy());
    browser.pipe(server).pipe(browser);
  });
}
