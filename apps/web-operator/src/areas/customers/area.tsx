import { BuildingIcon } from '../../icons';
import type { AppArea } from '../types';
import { CustomerPage } from './CustomerPage';
import { CUSTOMERS_PATH, CustomersPage } from './CustomersPage';

export const customersArea: AppArea = {
  id: 'customers',
  path: CUSTOMERS_PATH,
  label: 'Kunden',
  icon: BuildingIcon,
  visible: true,
  Page: CustomersPage,
  detail: { heading: 'Kunde', Page: CustomerPage },
};
