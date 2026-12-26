// recreate-proxy.sh, der Notweg für den Türsteher.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import {
  ALLOW_PRESENCE,
  arrangeComposeDiffers,
  COMPOSE_DIFFERS,
  expectComposeDiffersNamed,
  isProxyQuery,
  it,
  SUITE,
  WINDOWS_LINE_END,
  withAllow,
} from './deploy-script.test-support.mjs';
import { envText, LEAK_MARKER, release } from './fake-server.test-support.mjs';
import {
  ALLOW,
  ALLOW_ADDRESS,
  ALLOW_INVALID,
  ALLOW_LINE_FORMS,
  ALLOW_MAPPED,
  ALLOW_NARROW,
  ALLOW_READ_BY_COMPOSE,
  ALLOW_TOO_WIDE,
  expectAllowNamedNotShown,
  expectMappedNamed,
  expectTooWideNamed,
  withAllowLines,
} from './operator-allow-cases.test-support.mjs';

// Notweg bei Dauerangriff (ADR 0071 Nachtrag 2026-12-11, docs/betrieb-ernstfall.md Abschnitt 10): Nach dem Setzen oder
// Löschen der Zeile in server.env erstellt dieser Befehl den Türsteher der laufenden Fassung neu — erst nach der
// Prüfung der Erlaubnisliste und der Compose-Konfiguration, danach mit dem Lebenszeichen der Restaurants durch ihn.
//   deploy/server/recreate-proxy.sh   Umgebung wie deploy.sh
describe('recreate-proxy.sh', SUITE, () => {
  const narrowed = (server) =>
    server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: `${ALLOW_ADDRESS}/32` }));

  it('recreates only the proxy of the running release, then checks the restaurant way through it', async ({
    server,
    w,
  }) => {
    server.setRunningRelease('A');
    narrowed(server);
    const result = await server.recreateProxy();
    expect(result.code, result.output).toBe(0);
    const ups = w.of('up');
    expect(ups).toHaveLength(1);
    expect(ups[0].args).toMatch(/(^| )--force-recreate( |$)/);
    expect(ups[0].args).toMatch(/(^| )--no-deps( |$)/);
    expect(ups[0].args).toMatch(/ proxy$/);
    expect(ups[0].app).toBe(release('A').FLOVU_APP_IMAGE);
    expect(ups[0].secrets).toBe(server.serverEnvValues.FLOVU_SECRETS_DIR);
    const order = w.workSteps();
    expect(order.indexOf('config')).toBeLessThan(order.indexOf('up'));
    expect(order.at(-1)).toBe('health');
    for (const step of ['pull', 'backup', 'migrate', 'stop']) expect(order).not.toContain(step);
    expect(server.stateFile('release.env')).toBe(envText(release('A')));
    w.expectLeakFree(result.output);
    expectAllowNamedNotShown(result.output, '');
  });

  it('asks for the check from another connection when the list is narrowed, and says a 200 there means stop', async ({
    server,
  }) => {
    server.setRunningRelease('A');
    narrowed(server);
    const result = await server.recreateProxy();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/anderen Anschluss/);
    expect(result.output).toMatch(/200/);
  });

  it('says that everyone may reach the operator name when server.env has no line', async ({
    server,
  }) => {
    server.setRunningRelease('A');
    const result = await server.recreateProxy();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/alle/);
    expect(result.output).not.toMatch(/anderen Anschluss/);
  });

  it.for(ALLOW_INVALID)(
    'refuses an allow list $label before touching the proxy',
    async ({ value }, { server, w }) => {
      server.setRunningRelease('A');
      server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value }));
      const result = await server.recreateProxy();
      expect(result.code).not.toBe(0);
      expect(w.steps()).not.toContain('up');
      expect(w.steps()).not.toContain('stop');
      expectAllowNamedNotShown(result.output, value);
      w.expectLeakFree(result.output);
    },
  );

  it.for(ALLOW_MAPPED)(
    'refuses an allow list $label before touching the proxy and says to enter IPv4 directly',
    async ({ value }, { server, w }) => {
      server.setRunningRelease('A');
      server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value }));
      const result = await server.recreateProxy();
      expect(result.code).not.toBe(0);
      expect(w.steps()).not.toContain('up');
      expectMappedNamed(result.output);
      expectAllowNamedNotShown(result.output, value);
    },
  );

  it.for(ALLOW_LINE_FORMS)(
    'refuses an allow list that server.env names $label before touching the proxy',
    async ({ lines }, { server, w }) => {
      server.setRunningRelease('A');
      server.setServerEnv(`${envText(server.serverEnvValues)}${lines.join('\n')}\n`);
      const result = await server.recreateProxy();
      expect(result.code).not.toBe(0);
      expect(w.steps()).not.toContain('up');
      expectAllowNamedNotShown(result.output, '');
      w.expectLeakFree(result.output);
    },
  );

  it.for(COMPOSE_DIFFERS)(
    'refuses before touching the proxy when compose $label, naming neither value',
    async (differs, { server, w }) => {
      server.setRunningRelease('A');
      arrangeComposeDiffers(server, differs);
      server.control('leak', `${LEAK_MARKER}\n`);
      const result = await server.recreateProxy();
      expect(result.code).not.toBe(0);
      for (const step of ['up', 'stop', 'health']) expect(w.steps()).not.toContain(step);
      expectComposeDiffersNamed(result.output);
      w.expectLeakFree(result.output);
    },
  );

  it.for(ALLOW_READ_BY_COMPOSE)(
    'compares the line $label with what compose reads before touching the proxy',
    async (form, { server, w }) => {
      server.setRunningRelease('A');
      server.setServerEnv(withAllowLines(envText(server.serverEnvValues), form));
      server.control('compose-allow', form.compose);
      const result = await server.recreateProxy();
      if (form.compose === ALLOW_NARROW) {
        expect(result.code, result.output).toBe(0);
      } else {
        expect(result.code).not.toBe(0);
        expect(w.steps()).not.toContain('up');
        expectComposeDiffersNamed(result.output);
      }
      expect(result.output).not.toContain(ALLOW_ADDRESS);
    },
  );

  it.for(ALLOW_PRESENCE)(
    'asks compose for the value of the proxy with the running release before recreating it, $label',
    async ({ line }, { server, w }) => {
      server.setRunningRelease('A');
      withAllow(server, line);
      const result = await server.recreateProxy();
      expect(result.code, result.output).toBe(0);
      const calls = server.dockerCalls();
      const query = calls.findIndex(isProxyQuery);
      expect(query).toBeGreaterThanOrEqual(0);
      expect(calls[query].app).toBe(release('A').FLOVU_APP_IMAGE);
      expect(query).toBeLessThan(calls.findIndex((call) => call.step === 'up'));
    },
  );

  it('names the Windows line end when the allow line carries one', async ({ server, w }) => {
    server.setRunningRelease('A');
    server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: `${ALLOW_NARROW}\r` }));
    const result = await server.recreateProxy();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    expect(result.output).toMatch(WINDOWS_LINE_END);
  });

  it('says the prefix is too wide when the list would let everyone in', async ({ server, w }) => {
    server.setRunningRelease('A');
    const [everyone] = ALLOW_TOO_WIDE;
    server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: everyone.value }));
    const result = await server.recreateProxy();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    expectTooWideNamed(result.output);
    expectAllowNamedNotShown(result.output, everyone.value);
  });

  it('refuses without a running release', async ({ server, w }) => {
    narrowed(server);
    const result = await server.recreateProxy();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
  });

  it('refuses while another run holds the lock', async ({ server, w }) => {
    server.setRunningRelease('A');
    server.control('lock-busy');
    const result = await server.recreateProxy();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
  });

  it('refuses an invalid compose configuration before touching the proxy', async ({
    server,
    w,
  }) => {
    server.setRunningRelease('A');
    server.control('exit-config', '1');
    const result = await server.recreateProxy();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
  });

  it('fails loudly with the way back when the restaurants do not answer through the new proxy', async ({
    server,
  }) => {
    server.setRunningRelease('A');
    narrowed(server);
    server.control('unhealthy', `${release('A').FLOVU_APP_IMAGE}\n`);
    const result = await server.recreateProxy();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Rückweg/);
    expectAllowNamedNotShown(result.output, '');
  });

  it('shows no value from environment or secret files and no container output', async ({
    server,
    w,
  }) => {
    server.setRunningRelease('A');
    narrowed(server);
    server.control('leak', `${LEAK_MARKER}\n`);
    const result = await server.recreateProxy();
    expect(result.code, result.output).toBe(0);
    w.expectLeakFree(result.output);
  });
});
