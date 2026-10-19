// VERBOTEN: eine Oberflaechen-App importiert @fluvo/core. Apps sprechen nur ueber @fluvo/schemas
// (Zod/Typen) mit dem Backend; @fluvo/core zieht @fluvo/db und damit pg herein (ADR 0020). Die
// Regel `app-allowed-deps` muss diesen Import als Verstoss melden.
import { businessDateFor } from '@fluvo/core';

export const forbiddenValue = `web-staff darf das nicht: ${businessDateFor.name}`;
