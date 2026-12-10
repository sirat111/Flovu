import { customersArea } from './customers/area';
import { priceListArea } from './price-list/area';
import type { AppArea } from './types';

export type { AppArea } from './types';

// Reihenfolge der Seitenleiste. Der erste sichtbare Bereich ist die Startseite.
export const AREAS: readonly AppArea[] = [customersArea, priceListArea];
