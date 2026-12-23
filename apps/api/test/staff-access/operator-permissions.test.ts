import { fastify } from 'fastify';
import { describe, expect, it } from 'vitest';
import { operatorMay } from '../../src/plugins/auth.js';
import { collectOperatorPermissions } from '../../src/plugins/operator-permissions.js';

// Die Liste der Befugnisse für die Sitzungsabfrage des Betreibers entsteht aus den Routen selbst (ADR 0075, Nachtrag
// 2026-12-19): Sie kann nichts nennen, was keine Route freischaltet, und nichts auslassen.

const answer = async () => ({ ok: true });

describe('permissions collected from the routes', () => {
  it('names each permission of an opened route once, in the fixed order', async () => {
    const app = fastify();
    const permissions = collectOperatorPermissions(app);
    app.post('/b', operatorMay('receipt'), answer);
    app.post('/a', operatorMay('orders'), answer);
    app.post('/c', operatorMay('receipt'), answer);
    await app.ready();
    expect(permissions()).toEqual(['orders', 'receipt']);
    await app.close();
  });

  it('sees routes of nested plugins registered later', async () => {
    const app = fastify();
    const permissions = collectOperatorPermissions(app);
    await app.register(
      async (api) => {
        await api.register(async (scoped) => {
          scoped.post('/menu', { ...operatorMay('menu') }, answer);
        });
      },
      { prefix: '/api' },
    );
    await app.ready();
    expect(permissions()).toEqual(['menu']);
    await app.close();
  });

  it('names nothing for routes that are not opened', async () => {
    const app = fastify();
    const permissions = collectOperatorPermissions(app);
    app.get('/read', answer);
    app.post('/write', answer);
    app.post('/configured', { config: {} }, answer);
    await app.ready();
    expect(permissions()).toEqual([]);
    await app.close();
  });
});
