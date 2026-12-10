// VERBOTEN (Gegenprobe für test/module-boundary.test.ts): Die Betreiber-App greift in die Tablet-App. Die beiden
// Oberflächen teilen keinen Code; nur @fluvo/schemas ist gemeinsam. Die Regel `app-allowed-deps` muss das melden.
import { DEVICE_TOKEN_STORAGE_KEY } from '../../../web-staff/src/device-token';

export const forbiddenValue = `web-operator darf das nicht: ${DEVICE_TOKEN_STORAGE_KEY.length}`;
