import { TagIcon } from '../../icons';
import type { AppArea } from '../types';
import { PRICE_LIST_PATH } from './paths';
import { PriceListPage } from './PriceListPage';
import { VersionPage } from './VersionPage';

export const priceListArea: AppArea = {
  id: 'price-list',
  path: PRICE_LIST_PATH,
  label: 'Preisliste',
  icon: TagIcon,
  visible: true,
  Page: PriceListPage,
  detail: { heading: 'Fassung', Page: VersionPage },
};
