import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  SetAiIntakeInputSchema,
  VoiceIntakeSwitchedPayloadSchema,
  type SetAiIntakeInput,
  type UserRole,
} from '@fluvo/schemas';
import { readAiIntakeSwitch } from './intake-state.js';

// KI-Annahme ein- und ausschalten (FA-13): Inhaber und Annahme duerfen es, weil die Annahme im Betrieb als Erste merkt,
// dass die KI nicht mehr abnehmen soll. Ein Ereignis entsteht nur bei echter Aenderung, ohne Bestellbezug und nur mit
// altem und neuem Wert; wer geschaltet hat, steht im Akteur.

export type SetAiIntakeResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' };

// Heute kennt das Schema nur diese beiden Rollen; die Pruefung bleibt fuer spaetere Rollen stehen.
const SWITCHING_ROLES: ReadonlySet<UserRole> = new Set<UserRole>(['owner', 'annahme']);

export async function setAiIntake(tx: Tx, input: SetAiIntakeInput): Promise<SetAiIntakeResult> {
  const parsed = SetAiIntakeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!SWITCHING_ROLES.has(data.role)) return { ok: false, error: 'forbidden' };

  // Erst die Zeile anlegen (ohne Zeile ist die KI aus), dann sperren: So warten gleichzeitige Schalter aufeinander, auch
  // ein „aus“ auf ein „an“, das die Zeile gerade anlegt, und nur eine echte Aenderung schreibt ein Ereignis.
  await tx.execute(sql`
    insert into voice_intake_settings (tenant_id)
    values (current_setting('app.tenant_id')::uuid)
    on conflict (tenant_id) do nothing
  `);
  const before = await readAiIntakeSwitch(tx, true);
  if (before === undefined)
    throw new Error('setAiIntake: Schalter nach dem Anlegen nicht lesbar (Invariante verletzt)');
  if (before === data.enabled) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update voice_intake_settings set enabled = ${data.enabled}, updated_at = now()
     where tenant_id = current_setting('app.tenant_id')::uuid
  `);
  if ((upd.rowCount ?? 0) === 0)
    throw new Error('setAiIntake: Schalter trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  const payload = VoiceIntakeSwitchedPayloadSchema.parse({ from: before, to: data.enabled });
  const event = await appendOrderEvent(tx, {
    type: 'voice_intake.switched',
    actor: data.actor,
    payload,
  });
  if (event.status !== 'recorded')
    throw new Error('setAiIntake: voice_intake.switched wurde nicht neu aufgezeichnet');
  return { ok: true, changed: true };
}
