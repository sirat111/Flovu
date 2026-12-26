import { describe, expect, it } from 'vitest';
import { respond } from './fake-services.mjs';

// Attrappe für die Vorführung der Sicherung: Sie spielt den S3-Speicher am zweiten Ort und den
// Wächter. Der Sicherungs-Container spricht mit ihr wie mit den echten Diensten.

const lockQuery = { method: 'GET', url: '/fluvo-demo?object-lock=', bodyBytes: 0 };
const upload = { method: 'PUT', url: '/fluvo-demo/fluvo-x.age', bodyBytes: 1234 };

describe('respond — storage', () => {
  it('reports the object lock as enabled', () => {
    const answer = respond({ rejectUploads: false }, lockQuery);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain('<ObjectLockEnabled>Enabled</ObjectLockEnabled>');
    expect(answer.note).toBeUndefined();
  });

  it('accepts an upload and names key and size', () => {
    const answer = respond({ rejectUploads: false }, upload);
    expect(answer.status).toBe(200);
    expect(answer.headers.ETag).toMatch(/^".+"$/);
    expect(answer.note).toContain('fluvo-x.age');
    expect(answer.note).toContain('1234');
  });

  // 403 statt 5xx: Die S3-Bibliothek wiederholt einen Zugriffsfehler nicht, die Vorführung bleibt kurz.
  it('rejects an upload with an access error when told to', () => {
    const answer = respond({ rejectUploads: true }, upload);
    expect(answer.status).toBe(403);
    expect(answer.body).toContain('<Code>AccessDenied</Code>');
    expect(answer.note).toMatch(/abgelehnt/);
  });

  it('answers anything else with 404', () => {
    expect(
      respond({ rejectUploads: false }, { method: 'DELETE', url: '/fluvo-demo/x', bodyBytes: 0 })
        .status,
    ).toBe(404);
  });
});

describe('respond — monitoring', () => {
  it('records the ok heartbeat', () => {
    const answer = respond(
      { rejectUploads: false },
      { method: 'POST', url: '/hb/ok', bodyBytes: 0 },
    );
    expect(answer.status).toBe(200);
    expect(answer.note).toMatch(/lebt/);
    expect(answer.body).toBe('OK');
  });

  it('records the failed heartbeat', () => {
    const answer = respond(
      { rejectUploads: true },
      { method: 'POST', url: '/hb/fail', bodyBytes: 0 },
    );
    expect(answer.status).toBe(200);
    expect(answer.note).toMatch(/gescheitert/);
    expect(answer.body).toBe('OK');
  });
});
