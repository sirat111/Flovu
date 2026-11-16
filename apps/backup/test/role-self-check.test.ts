import { describe, expect, it } from 'vitest';
import { appRoleCheck, roleSelfCheck } from '../src/database/source.ts';

// Abbildung der Selbstprüfungs-Zeile auf Probleme, ohne Datenbank: Der Ersatz-Client liefert die
// Zeile, die role-self-check.sql bzw. die Abfrage der Laufzeitrolle sonst liefern würde.

const GOOD = {
  role_exists: true,
  is_superuser: false,
  bypasses_rls: true,
  can_create_db: false,
  can_create_role: false,
  can_replicate: false,
  inherits: true,
  read_only: true,
  reads_all_data: true,
  extra_memberships: 0,
  members: 0,
  owned_objects: 0,
  writable_tables: 0,
};

const answering = (rows: readonly object[]) => ({
  query: async () => ({ rows: [...rows] }),
});

describe('roleSelfCheck', () => {
  it('accepts the role set up as intended', async () => {
    expect(await roleSelfCheck(answering([GOOD]), 'fluvo_backup')).toEqual({ ok: true });
  });

  // Ein Mitglied der Sicherungsrolle erbte ihr Leserecht über alle Restaurants.
  it('reports members of the role', async () => {
    expect(await roleSelfCheck(answering([{ ...GOOD, members: 1 }]), 'fluvo_backup')).toEqual({
      ok: false,
      problems: ['has_members'],
    });
  });

  it('reports every problem at once', async () => {
    const result = await roleSelfCheck(
      answering([{ ...GOOD, read_only: false, writable_tables: 2, owned_objects: 1 }]),
      'fluvo_backup',
    );
    expect(result).toEqual({ ok: false, problems: ['not_read_only', 'owns_objects', 'can_write'] });
  });

  it('reports a missing role', async () => {
    expect(await roleSelfCheck(answering([{ ...GOOD, role_exists: false }]), 'x')).toEqual({
      ok: false,
      problems: ['missing_role'],
    });
  });
});

// Die Probe sieht nur die frisch angelegten Rollen der Wegwerf-Instanz; ob die Laufzeitrolle in
// Produktion Sonderrechte hat, lässt sich nur an der Quelle prüfen.
describe('appRoleCheck', () => {
  it('accepts a runtime role without superuser or RLS bypass', async () => {
    expect(await appRoleCheck(answering([{ privileged: false }]), 'fluvo_app')).toEqual({
      ok: true,
    });
  });

  it.each([[{ privileged: true }], [{ privileged: null }]])(
    'reports a privileged or unreadable runtime role (%o)',
    async (row) => {
      expect(await appRoleCheck(answering([row]), 'fluvo_app')).toEqual({
        ok: false,
        problems: ['app_role_privileged'],
      });
    },
  );

  it('reports a missing runtime role', async () => {
    expect(await appRoleCheck(answering([]), 'fluvo_app')).toEqual({
      ok: false,
      problems: ['app_role_privileged'],
    });
  });
});
