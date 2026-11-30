import type { MouseEvent } from 'react';
import type { OwnerCombo } from '@fluvo/schemas';
import type { PartNames } from './combo-text';
import type { ComboSheet } from './combo-sheet-state';
import type { PickMenu } from './offer-menu';
import type { SheetControls } from './offer-sheet-controls';
import type { RequestFocus, Said } from './offers-page-hooks';
import type { ComboEditing } from './use-combo-editing';
import type { ComboListState } from './use-combo-page';
import type { ComboToppings } from './use-combo-toppings';
import type { OfferMenuState } from './use-offer-menu';

// Was die Teile des offenen Blatts „Kombi“ aus dem Stand der Seite brauchen.

export interface ComboSheetHostProps {
  readonly ids: string;
  readonly list: ComboListState;
  readonly editing: ComboEditing;
  readonly toppings: ComboToppings;
  readonly menuState: OfferMenuState;
  readonly loadMenu: () => Promise<PickMenu | null>;
  readonly said: Said | null;
  // Ändern geht gerade nicht (offline, Server gestört).
  readonly changeWhy: string | null;
  readonly announce: (text: string) => void;
  readonly lastSaidId: () => number;
  readonly requestFocus: RequestFocus;
}

export interface ViewContext {
  readonly host: ComboSheetHostProps;
  readonly sheet: ComboSheet;
  // Die Kombi im zuletzt geladenen Stand; `null` beim Anlegen.
  readonly current: OwnerCombo | null;
  readonly head: SheetControls;
  readonly names: Omit<PartNames, 'saved'>;
  readonly counts: (event: MouseEvent) => boolean;
  readonly removeWhy: string | null;
  readonly saveWhy: string | null;
}
