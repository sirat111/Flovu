// deploy.sh lehnt ungültige, zu weite und IPv6-verpackte IPv4-Werte der Erlaubnisliste ab; übrige Einstellungen
// des Betreiber-Bereichs in deploy-operator-settings.test.mjs.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe } from 'vitest';
import {
  expectOperatorRefusedBeforeWork as expectRefusedBeforeWork,
  it,
  operatorRunning as running,
  SUITE,
} from './deploy-script.test-support.mjs';
import { envText } from './fake-server.test-support.mjs';
import {
  ALLOW,
  ALLOW_INVALID,
  ALLOW_MAPPED,
  ALLOW_TOO_WIDE,
  expectAllowNamedNotShown,
  expectMappedNamed,
  expectTooWideNamed,
} from './operator-allow-cases.test-support.mjs';

// Ohne Name, Zugang und Schlüssel des Betreiber-Bereichs startet die neue Aufstellung nicht (ADR 0071). Das soll
// vor dem Holen, Sichern und Umbauen auffallen, mit den Namen der Felder und ohne ihre Werte.
describe('deploy.sh checks the operator settings before any step', SUITE, () => {
  it.for(ALLOW_INVALID)(
    'refuses an operator allow list $label and names only the field',
    async ({ value }, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value }));
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expectAllowNamedNotShown(result.output, value);
    },
  );

  it.for(ALLOW_TOO_WIDE)(
    'refuses an operator allow list $label and says the prefix is too wide',
    async ({ value }, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value }));
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expectTooWideNamed(result.output);
      expectAllowNamedNotShown(result.output, value);
    },
  );

  it.for(ALLOW_MAPPED)(
    'refuses an operator allow list $label and says to enter IPv4 directly',
    async ({ value }, { server, w }) => {
      const before = await running(server, w);
      server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: value }));
      const result = await server.deploy([server.releaseFile('B')]);
      expectRefusedBeforeWork(w, result, before);
      expectMappedNamed(result.output);
      expectAllowNamedNotShown(result.output, value);
    },
  );
});
