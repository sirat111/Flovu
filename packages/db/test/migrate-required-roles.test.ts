import { DEFAULT_REQUIRED_ROLES } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';

// Der Umbau-Läufer prüft vor dem ersten Schritt die Rollen, denen Migrationen Rechte und Policies vergeben, die aber
// ein Rollen-Skript anlegt (ADR 0069 A). Ohne Angabe gilt diese Liste; fehlte die Betreiber-Rolle darin, liefe der
// Umbau auf einem Server ohne sie in Migration 0053 und bräche erst dort ab.
describe('required roles of the migration runner', () => {
  it('contain fluvo_operator by default', () => {
    expect(DEFAULT_REQUIRED_ROLES).toContain('fluvo_operator');
  });
});
