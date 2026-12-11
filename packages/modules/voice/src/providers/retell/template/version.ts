import { RETELL_SETUP_LIMITS } from '@fluvo/schemas';

// Version der Vorlage (ADR 0068 Punkt 1). Jede Änderung an Ablauf, Texten oder Einstellungen der Vorlage ist ein PR mit
// neuer Version; die Version steht in der `AgentSpec` und damit im Fingerabdruck, sodass ein Wechsel den Abgleich bei
// allen Restaurants auslöst.
export const TEMPLATE_VERSION = 2;

// Sprachmodell des Ablaufs. E9 (Modell und Stimme) ist offen; bis dahin das Modell des Prüfstands. Der Wert steht bei den
// festen Werten der Einrichtung in `packages/schemas`, gegen die auch die Prüfliste prüft. Ein Wechsel ändert Verhalten
// und Kosten und braucht eine neue Vorlagen-Version.
export const RETELL_MODEL = RETELL_SETUP_LIMITS.model;
