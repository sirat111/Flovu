// „Neue Bestellung“ und „Bestellung ändern“ als ein eigener Teil der App: Sie teilen sich fast alles, und beim Start
// braucht sie niemand. Geladen über `use-order-pages.ts`; wer sie von hier fest einbindet, holt sie zurück in den Start
// (die Größengrenze beim Bau hält das auf).
export { AmendPage } from '../amend/AmendPage';
export { NewOrderPage } from '../new-order/NewOrderPage';
