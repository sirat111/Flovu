// Attrappe für `pnpm demo:backup`: spielt den S3-Speicher am zweiten Ort und den Wächter, damit die
// Vorführung ohne Anbieter läuft. Antwortet nur auf das, was der Sicherungs-Container fragt; `note`
// ist die Zeile, die die Vorführung Sirat zeigt. Nur für die Vorführung, nie im Betrieb.

const LOCK_ENABLED =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<ObjectLockConfiguration><ObjectLockEnabled>Enabled</ObjectLockEnabled></ObjectLockConfiguration>';
const ACCESS_DENIED =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<Error><Code>AccessDenied</Code><Message>Ablage absichtlich abgelehnt</Message></Error>';

const xml = { 'Content-Type': 'application/xml' };

/** Antwort auf eine Anfrage; `state.rejectUploads` lässt jede Ablage scheitern. */
export function respond(state, { method, url, bodyBytes }) {
  const [path = '', query = ''] = url.split('?');
  const parts = path.split('/').filter((part) => part !== '');

  if (method === 'GET' && parts.length === 1 && query.startsWith('object-lock')) {
    return { status: 200, headers: xml, body: LOCK_ENABLED };
  }
  if (method === 'PUT' && parts.length >= 2) {
    const key = parts.slice(1).join('/');
    if (state.rejectUploads) {
      return {
        status: 403,
        headers: xml,
        body: ACCESS_DENIED,
        note: `Speicher: Ablage von ${key} abgelehnt`,
      };
    }
    return {
      status: 200,
      headers: { ETag: '"fluvo-demo"' },
      body: '',
      note: `Speicher: ${key} angenommen (${bodyBytes} Bytes, verschlüsselt)`,
    };
  }
  // „OK“ wie der echte Wächter: Nur mit diesem Text zählt der Container die Meldung als angekommen.
  if (method === 'POST' && path === '/hb/ok') {
    return { status: 200, headers: {}, body: 'OK', note: 'Wächter: Lebenszeichen „lebt“ erhalten' };
  }
  if (method === 'POST' && path === '/hb/fail') {
    return {
      status: 200,
      headers: {},
      body: 'OK',
      note: 'Wächter: Meldung „gescheitert“ erhalten',
    };
  }
  return { status: 404, headers: {}, body: '' };
}
