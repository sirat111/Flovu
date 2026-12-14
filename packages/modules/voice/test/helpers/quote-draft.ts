import { SavedQuoteDraftSchema, type QuoteOrderArgs, type SavedQuoteDraft } from '@fluvo/schemas';

// Was ein Testdoppel des Ports zu den Argumenten von `quote_order` ablegt. Die gemerkte Adresse kennt es nicht und nimmt
// eine feste, erkennbar unechte.
export function draftOfCall(args: QuoteOrderArgs): SavedQuoteDraft {
  const contact = args.contact_name === undefined ? {} : { contact_name: args.contact_name };
  if (args.order_type !== 'delivery') {
    return SavedQuoteDraftSchema.parse({
      order_type: args.order_type,
      items: args.items,
      ...contact,
    });
  }
  return SavedQuoteDraftSchema.parse({
    order_type: 'delivery',
    items: args.items,
    ...contact,
    delivery_address: args.delivery_address ?? {
      street: 'Gemerkte Gasse (erfunden)',
      house_number: '1',
      postal_code: '99901',
    },
    ...(args.delivery_address === undefined ? { delivery_address_remembered: true } : {}),
  });
}
