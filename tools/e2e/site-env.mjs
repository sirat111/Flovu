// Die Restaurant-Website im Ende-zu-Ende-Lauf. Sie ist ein eigener Server neben dem der Restaurant-App und wählt den
// Auftritt allein nach dem Rechnernamen der Anfrage. Ihr Port folgt aus dem Port des Laufs, damit ein Lauf neben einem
// Vorführ-Server (`FLOVU_E2E_PORT`) auch die Website mitnimmt; eine eigene Einstellung gibt es dafür nicht.
import { e2ePortFrom } from './e2e-port.js';

// Der Port direkt über dem des Servers gehört dem TLS-Vorsatz für WebKit.
const SITE_PORT_OFFSET = 2;
const HIGHEST_PORT = 65535;

/** @param {Readonly<Record<string, string | undefined>>} env */
export function sitePortFrom(env) {
  const port = e2ePortFrom(env) + SITE_PORT_OFFSET;
  if (port > HIGHEST_PORT) {
    throw new Error(
      `FLOVU_E2E_PORT lässt keinen Port für die Website: Sie läuft ${SITE_PORT_OFFSET} darüber.`,
    );
  }
  return port;
}

/**
 * Adresse eines Auftritts im Lauf, ohne Schrägstrich am Ende. Chromium löst `*.localhost` auf den eigenen Rechner auf.
 *
 * @param {string} host
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function siteUrl(host, env) {
  return `http://${host}:${sitePortFrom(env)}`;
}
