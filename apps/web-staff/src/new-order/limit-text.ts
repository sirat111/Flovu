import { MAX_ORDER_POSITIONS, MAX_POSITION_QUANTITY } from '@fluvo/schemas';
import type { DraftEditFailure } from './order-draft';
import { EXTRAS_LIMIT_TEXT } from './PositionSheet';
import { REMOVALS_LIMIT_TEXT } from './WithoutSection';

// Warum eine Änderung am Entwurf nicht ging, am Zettel und als Ansage.
export const LIMIT_TEXT: Readonly<Record<DraftEditFailure, string>> = {
  position_limit: `Höchstens ${MAX_ORDER_POSITIONS} Positionen je Bestellung.`,
  quantity_limit: `Menge höchstens ${MAX_POSITION_QUANTITY} je Position.`,
  option_limit: EXTRAS_LIMIT_TEXT,
  removal_limit: REMOVALS_LIMIT_TEXT,
  unknown_line: 'Diese Position steht nicht mehr auf dem Zettel.',
  field_limit: 'Zu lang für dieses Feld.',
  locked: 'Die Bestellung ist abgeschickt; der Zettel ist bis zum Ergebnis gesperrt.',
};
