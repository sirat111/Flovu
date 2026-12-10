import { TagIcon } from '../../icons';
import type { AppArea } from '../types';

// Ausgeblendet, bis die Preisliste Inhalt hat.
export const priceListArea: AppArea = {
  id: 'price-list',
  path: '/preisliste',
  label: 'Preisliste',
  icon: TagIcon,
  visible: false,
  Page: () => null,
};
