import { BuildingIcon } from '../../icons';
import type { AppArea } from '../types';

// Ausgeblendet, bis die Kundenliste Inhalt hat.
export const customersArea: AppArea = {
  id: 'customers',
  path: '/kunden',
  label: 'Kunden',
  icon: BuildingIcon,
  visible: false,
  Page: () => null,
};
