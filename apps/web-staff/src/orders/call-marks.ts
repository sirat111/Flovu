import type { Channel, OpenOrderListItem } from '@fluvo/schemas';

// Zwei Hinweise an der Annahme, als Wort in Zeile und Jetzt-Leiste; das Detail zeigt „ohne Rufnummer“ dort, wo sonst die
// Nummer steht. Beide sperren nichts.

export const WITHOUT_PHONE_MARK = 'ohne Rufnummer';

// Nur bei Bestellungen, die ohne Personal hereinkamen: Wer von Hand annimmt, hat selbst entschieden, keine Nummer
// einzutragen. `Record` über die Kanal-Union, damit ein neuer Kanal hier entschieden werden muss.
const TAKEN_WITHOUT_STAFF: Readonly<Record<Channel, boolean>> = {
  voice: true,
  manual: false,
  website: true,
};

// `withoutPhone`: eine Lieferung, bei der die Rufnummer fehlt.
export function isUnreachable(channel: Channel, withoutPhone: boolean): boolean {
  return TAKEN_WITHOUT_STAFF[channel] && withoutPhone;
}

// „vielleicht doppelt“ gilt für jeden Weg der Annahme: Den zweiten Anruf nimmt oft ein Mensch an.
export function callMarksOf(order: OpenOrderListItem): readonly string[] {
  const { channel, without_phone, possible_duplicate_of: twin } = order;
  return [
    ...(isUnreachable(channel, without_phone === true) ? [WITHOUT_PHONE_MARK] : []),
    ...(twin === undefined ? [] : [`vielleicht doppelt, wie ${twin}`]),
  ];
}
