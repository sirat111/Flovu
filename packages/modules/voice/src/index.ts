// Modul `voice`: die Pruef-Funktionen des Kerns als Antworten an eine KI am Telefon. Der Kern rechnet und fragt ab, das
// Modul formuliert die Saetze. Es importiert nur Kern, Schemas und Datenbank.

export { tenantCheckPort, type OrderCheckPort } from './check-port.js';
export {
  handleCheckCall,
  type CheckCall,
  type CheckCallContext,
  type CheckCallDeps,
} from './handle-check-call.js';
export { speakMenuItemCheck } from './speech/menu-item.js';
export { speakOrderQuoteCheck } from './speech/order-quote.js';
export { speakAddressCheck } from './speech/address.js';
export { speakOpeningCheck } from './speech/opening.js';
export { speakCustomerCheck } from './speech/customer.js';
