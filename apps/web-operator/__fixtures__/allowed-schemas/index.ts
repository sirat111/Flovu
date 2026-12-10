// ERLAUBT (Gegenprobe für test/module-boundary.test.ts): Die Betreiber-App importiert @fluvo/schemas, den einzigen
// Repo-Weg einer Oberfläche.
import { OperatorSignInBodySchema } from '@fluvo/schemas';

export const allowedValue = `web-operator darf das: ${OperatorSignInBodySchema.description ?? 'sign-in'}`;
