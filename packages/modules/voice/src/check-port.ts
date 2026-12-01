import {
  checkDeliveryAddress,
  checkMenuItem,
  checkOpeningState,
  checkOrderQuote,
  findKnownCustomer,
  type OrderCheckContext,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type {
  AddressCheck,
  CheckMenuItemArgs,
  KnownCustomerCheck,
  MenuItemCheck,
  OpeningCheck,
  OrderQuoteCheck,
  QuoteOrderArgs,
  ValidateAddressArgs,
} from '@fluvo/schemas';

// Die Pruef-Funktionen des Kerns, gebunden an ein Restaurant: Jeder Aufruf laeuft in einer eigenen Transaktion mit
// dessen Tenant-Kontext. Der Handler kennt nur diese Form; Tests ersetzen sie, ohne Datenbank.
export interface OrderCheckPort {
  readonly checkMenuItem: (
    args: CheckMenuItemArgs,
    ctx: OrderCheckContext,
  ) => Promise<MenuItemCheck>;
  readonly checkOrderQuote: (
    args: QuoteOrderArgs,
    ctx: OrderCheckContext,
  ) => Promise<OrderQuoteCheck>;
  readonly checkDeliveryAddress: (args: ValidateAddressArgs) => Promise<AddressCheck>;
  readonly checkOpeningState: (ctx: OrderCheckContext) => Promise<OpeningCheck>;
  readonly findKnownCustomer: (ctx: OrderCheckContext) => Promise<KnownCustomerCheck>;
}

// `tenantId` kommt aus der Zuordnung des Anrufs zum Restaurant auf dem Server, nie aus den Argumenten der KI. Eine
// eigene Transaktion je Aufruf, weil die Rechnung ihre Transaktion auf „nur lesen" stellt.
export function tenantCheckPort(tenantId: string): OrderCheckPort {
  return {
    checkMenuItem: (args, ctx) => withTenant(tenantId, (tx) => checkMenuItem(tx, args, ctx)),
    checkOrderQuote: (args, ctx) => withTenant(tenantId, (tx) => checkOrderQuote(tx, args, ctx)),
    checkDeliveryAddress: (args) => withTenant(tenantId, (tx) => checkDeliveryAddress(tx, args)),
    checkOpeningState: (ctx) => withTenant(tenantId, (tx) => checkOpeningState(tx, ctx)),
    findKnownCustomer: (ctx) => withTenant(tenantId, (tx) => findKnownCustomer(tx, ctx)),
  };
}
