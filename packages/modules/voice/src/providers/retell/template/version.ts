import { RETELL_SETUP_LIMITS } from '@fluvo/schemas';

// Version der Vorlage (ADR 0068 Punkt 1). Jede Änderung an Ablauf, Texten oder Einstellungen der Vorlage ist ein PR mit
// neuer Version; die Version steht in der `AgentSpec` und damit im Fingerabdruck, sodass ein Wechsel den Abgleich bei
// allen Restaurants auslöst.
export const TEMPLATE_VERSION = 11;

// Sprachmodell des Ablaufs: der Standard aus `RETELL_MODELS` (`packages/schemas`, ADR 0068 Nachtrag 2026-12-17). Ein
// Wechsel ändert Verhalten und Kosten und braucht eine neue Vorlagen-Version.
export const RETELL_MODEL = RETELL_SETUP_LIMITS.model;
