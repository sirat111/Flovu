// Gegenprobe-Fixture: Zwischenmodul ohne Betreiber-Bezug, das den Restaurant-Weg `@fluvo/db` importiert. Es selbst
// ist kein Betreiber-Code und verletzt keine Betreiber-Regel; gemeldet wird `../operator/via-shared.ts`.
import { withTenant } from '@fluvo/db';

export const tenantPath = withTenant;
