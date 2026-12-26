// rollback.sh lehnt ungültige und zu weite Werte der Erlaubnisliste ab; übrige Fälle der Erlaubnisliste in
// rollback-operator-allow.test.mjs.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe } from 'vitest';
import {
  expectAllowRefusalSaysWhatToDo,
  it,
  rollbackRefused,
  SUITE,
} from './deploy-script.test-support.mjs';
import { envText } from './fake-server.test-support.mjs';
import {
  ALLOW,
  ALLOW_INVALID,
  ALLOW_TOO_WIDE,
  expectAllowNamedNotShown,
  expectTooWideNamed,
} from './operator-allow-cases.test-support.mjs';

describe('rollback.sh', SUITE, () => {
  it.for(ALLOW_INVALID)(
    'refuses before any start when the operator allow list is $label, naming the field without its value',
    async ({ value }, { server, w }) => {
      const result = await rollbackRefused(server, w, () =>
        server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value })),
      );
      expectAllowNamedNotShown(result.output, value);
      expectAllowRefusalSaysWhatToDo(result.output);
    },
  );

  it.for(ALLOW_TOO_WIDE)(
    'refuses before any start when the operator allow list is $label and says the prefix is too wide',
    async ({ value }, { server, w }) => {
      const result = await rollbackRefused(server, w, () =>
        server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value })),
      );
      expectTooWideNamed(result.output);
    },
  );
});
