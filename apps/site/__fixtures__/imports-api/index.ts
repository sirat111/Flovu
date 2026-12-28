// VERBOTEN (Gegenprobe für test/module-boundary.test.ts): Die Website greift in den Code von apps/api. Gemeinsam ist nur
// @fluvo/schemas; die API erreicht sie allein über HTTP.
import { hostNameOf } from '../../../api/src/proxy';

export const forbiddenValue = `site darf das nicht: ${hostNameOf.name}`;
