// rollback.sh mit der Erlaubnisliste des Betreiber-Namens; ungültige und zu weite Werte in
// rollback-operator-allow-refused.test.mjs, übrige Fälle in rollback.test.mjs.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import {
  ALLOW_PRESENCE,
  ALLOW_STATUS,
  arrangeComposeDiffers,
  COMPOSE_DIFFERS,
  expectAllowRefusalSaysWhatToDo,
  expectComposeDiffersNamed,
  isProxyQuery,
  it,
  rollbackRefused,
  SUITE,
  twoReleases,
  WINDOWS_LINE_END,
  withAllow,
} from './deploy-script.test-support.mjs';
import {
  ENV_VALUE_MARKER,
  envText,
  LEAK_MARKER,
  release,
  SECRET_MARKER,
} from './fake-server.test-support.mjs';
import {
  ALLOW,
  ALLOW_ADDRESS,
  ALLOW_LINE_FORMS,
  ALLOW_MAPPED,
  ALLOW_NARROW,
  ALLOW_READ_BY_COMPOSE,
  expectAllowNamedNotShown,
  expectMappedNamed,
  withAllowLines,
} from './operator-allow-cases.test-support.mjs';

describe('rollback.sh', SUITE, () => {
  it.for(ALLOW_MAPPED)(
    'refuses before any start when the operator allow list is $label and says to enter IPv4 directly',
    async ({ value }, { server, w }) => {
      const result = await rollbackRefused(server, w, () =>
        server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value })),
      );
      expectMappedNamed(result.output);
    },
  );

  it.for(ALLOW_LINE_FORMS)(
    'refuses before any start when server.env names the operator allow list $label',
    async ({ lines }, { server, w }) => {
      const result = await rollbackRefused(server, w, () =>
        server.setServerEnv(`${envText(server.serverEnvValues)}${lines.join('\n')}\n`),
      );
      expectAllowNamedNotShown(result.output, '');
      expectAllowRefusalSaysWhatToDo(result.output);
    },
  );

  it.for(COMPOSE_DIFFERS)(
    'refuses before any start when compose $label, naming neither value',
    async (differs, { server, w }) => {
      const result = await rollbackRefused(server, w, () => {
        arrangeComposeDiffers(server, differs);
        server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
      });
      expectComposeDiffersNamed(result.output);
    },
  );

  it.for(ALLOW_READ_BY_COMPOSE)(
    'compares the line $label with what compose reads before any start',
    async (form, { server, w }) => {
      await twoReleases(w);
      server.resetCalls();
      server.setServerEnv(withAllowLines(envText(server.serverEnvValues), form));
      server.control('compose-allow', form.compose);
      const result = await server.rollback();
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
    'asks compose for the value of the proxy with the previous release before the start, $label',
    async ({ line }, { server, w }) => {
      await twoReleases(w);
      server.resetCalls();
      withAllow(server, line);
      const result = await server.rollback();
      expect(result.code, result.output).toBe(0);
      const calls = server.dockerCalls();
      const query = calls.findIndex(isProxyQuery);
      expect(query).toBeGreaterThanOrEqual(0);
      expect(calls[query].app).toBe(release('A').FLOVU_APP_IMAGE);
      expect(query).toBeLessThan(calls.findIndex((call) => call.step === 'up'));
    },
  );

  it('names the Windows line end when the allow line carries one', async ({ server, w }) => {
    const result = await rollbackRefused(server, w, () =>
      server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: `${ALLOW_NARROW}\r` })),
    );
    expect(result.output).toMatch(WINDOWS_LINE_END);
  });

  it.for(ALLOW_STATUS)(
    'tells in the end that the operator allow list is $label',
    async ({ line, status }, { server, w }) => {
      await twoReleases(w);
      withAllow(server, line);
      const result = await server.rollback();
      expect(result.code, result.output).toBe(0);
      expect(result.output).toMatch(status);
      expect(result.output).not.toContain(ALLOW_ADDRESS);
    },
  );
});
