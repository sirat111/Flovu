import { describe, expect, it } from 'vitest';
import { searchableFor } from './helpers/control-values.js';

// Kontrollwerte nur aus Ziffern oder a–f koennen zufaellig in einer UUID oder einem Zeitstempel stehen; die
// Suche danach laeuft deshalb ohne diese Felder. Ein echtes Vorkommen ausserhalb bleibt sichtbar.
describe('searchableFor', () => {
  const uuid = '34ef15ee-80bc-4930-9a1b-0c2d3e4f5a6b';

  it('does not find a digit control that only occurs inside a UUID or a timestamp', () => {
    const text = `{"tenant_id":"${uuid}","at":"2026-11-16T14:23:12.512Z","time":1794836393225}`;
    expect(searchableFor(text, '4930')).not.toContain('4930');
    expect(searchableFor(text, '23125')).not.toContain('23125');
  });

  it('still finds a digit control outside of UUIDs and timestamps', () => {
    const text = `{"tenant_id":"${uuid}","note":"+49 30 23125 999"}`;
    expect(searchableFor(text, '23125')).toContain('23125');
  });

  it('searches the full text for a control that is a UUID or has other characters', () => {
    const text = `{"tenant_id":"${uuid}","name":"Erika"}`;
    expect(searchableFor(text, uuid)).toContain(uuid);
    expect(searchableFor(text, 'Erika')).toContain('Erika');
  });
});
