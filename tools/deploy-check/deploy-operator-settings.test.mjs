// deploy.sh prüft die Einstellungen des Betreiber-Bereichs; die abgelehnten Werte der Erlaubnisliste stehen in
// deploy-operator-allow-refused.test.mjs.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import {
  ALLOW_PRESENCE,
  arrangeComposeDiffers,
  COMPOSE_DIFFERS,
  expectComposeDiffersNamed,
  expectOperatorRefusedBeforeWork as expectRefusedBeforeWork,
  isProxyQuery,
  it,
  MIGRATED,
  operatorRunning as running,
  SUITE,
  WINDOWS_LINE_END,
  withAllow,
} from './deploy-script.test-support.mjs';
import {
  APP_ENV_VALUES,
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
  ALLOW_NARROW,
  ALLOW_READ_BY_COMPOSE,
  ALLOW_VALID,
  expectAllowNamedNotShown,
  withAllowLines,
} from './operator-allow-cases.test-support.mjs';

// Ohne Name, Zugang und Schlüssel des Betreiber-Bereichs startet die neue Aufstellung nicht (ADR 0071). Das soll
// vor dem Holen, Sichern und Umbauen auffallen, mit den Namen der Felder und ohne ihre Werte.
describe('deploy.sh checks the operator settings before any step', SUITE, () => {
  const withoutKey = (values, key) =>
    Object.fromEntries(Object.entries(values).filter(([name]) => name !== key));

  it('checks the compose configuration with both environment files before the pull', async ({
    server,
    w,
  }) => {
    await w.deployOk('A');
    const order = w.steps();
    expect(order).toContain('config');
    expect(order.indexOf('config')).toBeLessThan(order.indexOf('pull'));
    const [config] = w.of('config');
    expect(config.args).toContain('--env-file');
    expect(config.app).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it.for([
    { label: 'missing', text: (values) => envText(withoutKey(values, 'FLOVU_OPERATOR_HOST')) },
    { label: 'empty', text: (values) => envText({ ...values, FLOVU_OPERATOR_HOST: '' }) },
  ])(
    'refuses with the operator host name $label in the server environment file',
    async ({ text }, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(text(server.serverEnvValues));
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expect(result.output).toContain('FLOVU_OPERATOR_HOST');
      expect(result.output).toMatch(/Server-Umgebungsdatei|server\.env/);
    },
  );

  it.for([
    { label: 'the restaurant host name', host: (values) => values.FLOVU_PUBLIC_HOST },
    { label: 'no dot', host: () => `betrieb-${ENV_VALUE_MARKER}` },
    { label: 'upper case', host: () => `Betrieb-${ENV_VALUE_MARKER}.flovu.test` },
    { label: 'a .localhost name', host: () => `betrieb-${ENV_VALUE_MARKER}.localhost` },
  ])('refuses an operator host name with $label', async ({ host }, { server, w }) => {
    const before = await running(server, w);
    server.setServerEnv(
      envText({ ...server.serverEnvValues, FLOVU_OPERATOR_HOST: host(server.serverEnvValues) }),
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
  });

  const PASSWORD = 'FLOVU_OPERATOR_PASSWORD';
  const KEY = 'FLOVU_OPERATOR_TOTP_KEY';
  it.for([
    { label: 'an empty password', field: PASSWORD, values: (v) => ({ ...v, [PASSWORD]: '' }) },
    { label: 'no password', field: PASSWORD, values: (v) => withoutKey(v, PASSWORD) },
    {
      label: 'a short password',
      field: PASSWORD,
      values: (v) => ({ ...v, [PASSWORD]: `${SECRET_MARKER}x` }),
    },
    {
      label: 'a password with a space',
      field: PASSWORD,
      values: (v) => ({ ...v, [PASSWORD]: `${v[PASSWORD]} x` }),
    },
    { label: 'no key', field: KEY, values: (v) => withoutKey(v, KEY) },
    { label: 'an empty key', field: KEY, values: (v) => ({ ...v, [KEY]: '' }) },
    {
      label: 'a key one character short',
      field: KEY,
      values: (v) => ({ ...v, [KEY]: v[KEY].slice(1) }),
    },
    {
      label: 'a key in plain base64',
      field: KEY,
      values: (v) => ({ ...v, [KEY]: `${v[KEY].slice(0, 41)}+/` }),
    },
    { label: 'a key with padding', field: KEY, values: (v) => ({ ...v, [KEY]: `${v[KEY]}=` }) },
  ])(
    'refuses app.env with $label and names only the field',
    async ({ field, values }, { server, w }) => {
      const before = await running(server, w);
      server.setSecretFile('app', envText(values(APP_ENV_VALUES)));
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expect(result.output).toContain(field);
      expect(result.output).toContain('app.env');
    },
  );

  it('refuses a field that app.env names twice', async ({ server, w }) => {
    const before = await running(server, w);
    server.setSecretFile('app', `${envText(APP_ENV_VALUES)}${KEY}=${APP_ENV_VALUES[KEY]}\n`);
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(KEY);
  });

  it.for(ALLOW_VALID)('accepts an operator allow list $label', async ({ value }, { server, w }) => {
    server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value }));
    const result = await w.deployOk('A');
    expect(result.output).not.toContain(value);
  });

  it.for(ALLOW_LINE_FORMS)(
    'refuses an operator allow list that server.env names $label',
    async ({ lines }, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(`${envText(server.serverEnvValues)}${lines.join('\n')}\n`);
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expectAllowNamedNotShown(result.output, '');
    },
  );

  it.for(ALLOW_PRESENCE)(
    'asks compose for the value of the proxy with the files of the start, before the pull, $label',
    async ({ line }, { server, w }) => {
      withAllow(server, line);
      await w.deployOk('A');
      const queries = w.of('config').filter(isProxyQuery);
      expect(queries).toHaveLength(1);
      expect(queries[0].args.match(/--env-file /g)).toHaveLength(2);
      expect(queries[0].app).toBe(release('A').FLOVU_APP_IMAGE);
      const order = server.dockerCalls();
      expect(order.findIndex(isProxyQuery)).toBeLessThan(
        order.findIndex((call) => call.step === 'pull'),
      );
    },
  );

  it.for(COMPOSE_DIFFERS)(
    'refuses before any step when compose $label, naming neither value',
    async (differs, { server, w }) => {
      const before = await running(server, w);
      arrangeComposeDiffers(server, differs);
      server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expectComposeDiffersNamed(result.output);
    },
  );

  it.for(ALLOW_READ_BY_COMPOSE)(
    'compares the line $label with what compose reads',
    async (form, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(withAllowLines(envText(server.serverEnvValues), form));
      server.control('compose-allow', form.compose);
      server.control('out-migrate', MIGRATED(0));
      const result = await server.deploy([server.releaseFile('B')]);
      if (form.compose === ALLOW_NARROW) {
        expect(result.code, result.output).toBe(0);
      } else {
        expectRefusedBeforeWork(w, result, before);
        expectComposeDiffersNamed(result.output);
      }
      expect(result.output).not.toContain(ALLOW_ADDRESS);
    },
  );

  it('names the Windows line end when the allow line carries one', async ({ server, w }) => {
    const before = await running(server, w);
    server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: `${ALLOW_NARROW}\r` }));
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toMatch(WINDOWS_LINE_END);
    expectAllowNamedNotShown(result.output, ALLOW_NARROW);
  });

  it('refuses an operator password in app.env that differs from the one in db.env', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.setSecretFile(
      'db',
      envText({ PROBE_SECRET: SECRET_MARKER, [PASSWORD]: `${SECRET_MARKER}${'q'.repeat(45)}` }),
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(PASSWORD);
    expect(result.output).toContain('db.env');
  });

  it('refuses an operator password that db.env names twice', async ({ server, w }) => {
    const before = await running(server, w);
    server.setSecretFile(
      'db',
      envText({ PROBE_SECRET: SECRET_MARKER, [PASSWORD]: APP_ENV_VALUES[PASSWORD] }) +
        `${PASSWORD}=${APP_ENV_VALUES[PASSWORD]}\n`,
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain(PASSWORD);
    expect(result.output).toContain('db.env');
  });

  // Ohne db.env lässt sich nicht prüfen, ob die Rolle das Passwort aus app.env kennt; das fällt laut auf.
  it('refuses when db.env is missing instead of skipping the comparison', async ({ server, w }) => {
    const before = await running(server, w);
    server.removeSecretFile('db');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('db.env');
  });

  it('shows which variables compose misses, and nothing else compose printed', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
    server.control(
      'out-config',
      `required variable FLOVU_EXAMPLE_NAME is missing a value: ${LEAK_MARKER}\n`,
    );
    server.control('exit-config', '1');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLOVU_EXAMPLE_NAME');
    expect(result.output).toMatch(/config/);
  });

  it('refuses an invalid compose configuration without a missing variable, pointing to the check by hand', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-config', `yaml: line 3: ${LEAK_MARKER}\n`);
    server.control('exit-config', '1');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toMatch(/config -q/);
  });

  // pg_hba.conf liest die Datenbank nur beim Start ihres Containers; eine neue Zeile wirkt erst nach dem Neuerstellen.
  it('refuses when the pg_hba.conf of the running database differs from the shipped one', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('out-hba', 'host all fluvo_app 10.157.2.0/24 scram-sha-256\n');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('pg_hba.conf');
    expect(result.output).toContain('--force-recreate db');
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it('reads pg_hba.conf from the running database container', async ({ server, w }) => {
    await running(server, w);
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code, result.output).toBe(0);
    const [hba] = w.of('hba');
    expect(hba.args).toMatch(/\bexec -T db\b/);
    expect(hba.args).toContain('/etc/postgresql/pg_hba.conf');
  });

  it('goes on when no database container runs yet on the first deployment', async ({
    server,
    w,
  }) => {
    server.control('exit-hba', '1');
    server.control('out-hba', '');
    await w.deployOk('A');
  });

  it('refuses when the running database cannot be asked once a release was deployed', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.control('exit-hba', '1');
    server.control('out-hba', '');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('pg_hba.conf');
  });
});
