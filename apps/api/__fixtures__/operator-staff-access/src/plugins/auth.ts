// Gegenprobe-Fixture: Der Restaurant-Sitzungs-Hook importiert die Kontoprüfung der Betreiber-Anmeldung im Kern
// unmittelbar, statt sie als Option hereingereicht zu bekommen (ADR 0075 Nachtrag 2026-12-14 Punkt 5). Die Regel
// `operator-code-imported-only-by-operator-places` muss ihn melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-mount-rule.test.ts` cruist sie gezielt.
import { checkOperatorSession } from '@fluvo/core/operator-auth';

export const probe = checkOperatorSession;
