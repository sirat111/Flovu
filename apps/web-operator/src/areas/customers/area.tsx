import { BuildingIcon } from '../../icons';
import type { AppArea } from '../types';
import { customerHeading } from './contract/paths';
import { CustomerDetailPage } from './CustomerDetailPage';
import { CUSTOMERS_PATH, CustomersPage } from './CustomersPage';

export const customersArea: AppArea = {
  id: 'customers',
  path: CUSTOMERS_PATH,
  label: 'Kunden',
  icon: BuildingIcon,
  visible: true,
  Page: CustomersPage,
  detail: { heading: customerHeading, Page: CustomerDetailPage },
};
