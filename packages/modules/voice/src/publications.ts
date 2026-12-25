import { sql, type Tx } from '@fluvo/db';

// Die veröffentlichten Fassungen des Bestell-Agenten (ADR 0068): Jede gebuchte Version steht in
// `voice_agent_publications`, damit ein Befehl die vorige wiederherstellen kann. Zurückgenommen (`withdrawn_at`) ist eine
// Version, die ein Befehl durch eine frühere ersetzt hat; erneutes Veröffentlichen hebt das auf. Die des Notfall-Agenten
// werden nicht festgehalten: Ihr Fingerabdruck entsteht aus der zweiten Nummer, und eine alte Nummer ließe sich daraus
// durch Probieren ermitteln.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

// Gilt gerade eine per Befehl wiederhergestellte frühere Fassung? Dann liegt eine zurückgenommene Version über der
// veröffentlichten. Ausdruck für eine Abfrage auf `voice_agent_syncs`.
export const ROLLED_BACK = sql`exists (
  select 1 from voice_agent_publications p
   where p.tenant_id = ${TENANT} and p.voice_agent_sync_id = voice_agent_syncs.id
     and p.withdrawn_at is not null and p.version > voice_agent_syncs.published_version)`;

const insertBookedVersion = (rowId: string) => sql`
  insert into voice_agent_publications
    (tenant_id, voice_agent_sync_id, version, fingerprint, template_version, frame_fingerprint, published_at)
  select s.tenant_id, s.id, s.published_version, s.published_fingerprint, s.published_template_version,
         s.published_frame_fingerprint, s.published_at
    from voice_agent_syncs s
    join voice_agents a on a.tenant_id = s.tenant_id and a.id = s.voice_agent_id
   where s.tenant_id = ${TENANT} and s.id = ${rowId} and s.published_version is not null
     and a.role = 'order'
  on conflict (tenant_id, voice_agent_sync_id, version)`;

// Hält die gerade gebuchte Fassung fest: vor jeder Buchung, die sie ersetzt, und nach dem Veröffentlichen. So fehlt auch
// eine Fassung nicht, die ein Server ohne diese Tabelle gebucht hat. Was gebucht ist, gilt; war es einmal
// zurückgenommen, ist das damit aufgehoben.
export async function keepBookedVersion(tx: Tx, rowId: string): Promise<void> {
  await tx.execute(sql`${insertBookedVersion(rowId)} do update set withdrawn_at = null`);
}

export type Publication = {
  readonly version: number;
  readonly fingerprint: string;
  readonly template_version: number;
  readonly frame_fingerprint: string;
};

// Die jüngste frühere Fassung, die nicht zurückgenommen ist.
export async function previousPublication(
  tx: Tx,
  rowId: string,
  version: number,
): Promise<Publication | undefined> {
  const res = await tx.execute<Publication>(
    sql`select version, fingerprint, template_version, frame_fingerprint
          from voice_agent_publications
         where tenant_id = ${TENANT} and voice_agent_sync_id = ${rowId}
           and version < ${version} and withdrawn_at is null
         order by version desc limit 1`,
  );
  return res.rows[0];
}

export async function withdrawVersion(
  tx: Tx,
  rowId: string,
  version: number,
  now: Date,
): Promise<void> {
  await tx.execute(
    sql`update voice_agent_publications set withdrawn_at = ${now.toISOString()}::timestamptz
         where tenant_id = ${TENANT} and voice_agent_sync_id = ${rowId} and version = ${version}`,
  );
}
