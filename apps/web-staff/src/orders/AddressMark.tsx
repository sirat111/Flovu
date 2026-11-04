import type { OrderListAddress } from '@fluvo/schemas';

// Kennzeichnung einer Lieferung ohne Straße oder Hausnummer (ADR 0040, Nachtrag 2026-11-04). Offen ist sie
// eine Aufforderung, beendet nur noch eine neutrale Tatsache. Sie sperrt nichts und steht als Text da, also
// auch für Vorleser und ohne Farbe. Ob nachzutragen ist, sagt der Server (`delivery_address_pending`).
export function AddressMark({
  pending,
  address,
}: {
  readonly pending: boolean;
  readonly address: Pick<OrderListAddress, 'street' | 'house_number'> | null;
}) {
  if (pending) return <span className="warn-note who__flag">Adresse nachtragen</span>;
  if (address === null || (address.street !== null && address.house_number !== null)) return null;
  return <span className="who__sub">Adresse unvollständig</span>;
}
