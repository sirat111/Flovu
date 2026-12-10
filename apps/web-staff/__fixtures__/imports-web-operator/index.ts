// VERBOTEN (Gegenprobe für apps/web-operator/test/module-boundary.test.ts): Die Tablet-App greift in die
// Betreiber-App. Die beiden Oberflächen teilen keinen Code; die Regel `app-allowed-deps` muss das melden.
import { OperatorApp } from '../../../web-operator/src/OperatorApp';

export const forbiddenValue = `web-staff darf das nicht: ${OperatorApp.name}`;
