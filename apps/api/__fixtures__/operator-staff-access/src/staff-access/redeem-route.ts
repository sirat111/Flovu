// Gegenprobe-Fixture: Der neutrale Speicher- und Einlöse-Ordner der Zugriffs-Sitzung importiert die Sitzungsprüfung des
// Betreiber-Ordners der API unmittelbar, statt die Kontoprüfung von der Einhängestelle hereingereicht zu bekommen (ADR
// 0075 Nachtrag 2026-12-14 Punkt 5). Die Regel `operator-code-imported-only-by-operator-places` muss ihn melden.
//
// Liegt unter `__fixtures__/` und wird von `pnpm depcruise` per `--exclude __fixtures__` nicht
// mitgeprueft; nur der Test `packages/db/test/operator-mount-rule.test.ts` cruist sie gezielt.
import { requireOperatorSession } from '../../../../src/operator/session-guard.js';

export const probe = requireOperatorSession;
