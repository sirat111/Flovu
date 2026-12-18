import { sql } from '@fluvo/db';
import { ActorSchema, UserRoleSchema, actorKindOf, type OwnerLogActor } from '@fluvo/schemas';

// Name und Rolle der handelnden Person, nur fuer den Inhaber (ADR 0052): gemeinsam fuer das Protokoll und die
// Lese-Ansicht einer Bestellung. Gespeichert ist nur die ID im Event-Log; der Name kommt beim Lesen live aus `users`
// und wird nie geloggt. Das Gate auf den Inhaber macht die Route.

// Die Bestell-Ereignisse des Protokolls (Storno, Aenderung, Ende ohne Uebergabe, „Gesehen“ an einer unvollstaendig
// gespeicherten Bestellung, Anlage mit Gesamtpreis von Hand), Wort fuer Wort wie die Bedingung des Teilindexes
// (Migration 0039), damit der Planer ihn nimmt. Nur bei ihnen nennt auch der Verlauf einer Bestellung den Namen; das
// „Gesehen“ steht dort gar nicht. Der Alias der Ereignistabelle ist `e`.
export const LOGGED_ORDER_EVENTS = sql`(e.type in ('order.cancelled', 'order.amended', 'order.ended_unpaid', 'order.incomplete_reviewed')
       or (e.type = 'order.created' and e.payload @> '{"manual_total": true}'::jsonb))`;

// Die User-ID eines Akteurs `user:<uuid>`, sonst `null`. Nur eine echte UUID wird umgewandelt: Ein kaputter
// gespeicherter Akteur darf die Abfrage nicht abbrechen; sein Ereignis faellt danach beim Pruefen einzeln heraus.
// Das Muster ist auf das Praefix `user:` verankert: Der Betreiber `operator:<uuid>` trifft nie eine Zeile in `users`,
// auch wenn seine Konto-ID denselben Wert haette wie die ID einer Person (ADR 0075 Punkt 3).
export const USER_ID_OF_ACTOR = sql`case
         when e.actor ~ '^user:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
         then substr(e.actor, 6)::uuid
       end`;

// Wer gehandelt hat. Name und Rolle nur fuer eine Person, so wie `users` sie jetzt fuehrt; jede andere Art, auch
// der Betreiber, bleibt ohne beides, gleich was die Abfrage mitliefert. Die ID des Akteurs verlaesst den Kern nie.
// `undefined`: Der gespeicherte Akteur hat keine bekannte Form.
export function namedActorOf(
  stored: string,
  userName: string | null,
  userRole: string | null,
): OwnerLogActor | undefined {
  const actor = ActorSchema.safeParse(stored);
  if (!actor.success) return undefined;
  const kind = actorKindOf(actor.data);
  if (kind !== 'staff') return { kind, name: null, role: null };
  const role = UserRoleSchema.safeParse(userRole);
  return { kind, name: userName, role: role.success ? role.data : null };
}
