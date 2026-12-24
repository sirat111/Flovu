import { describe, expect, it } from 'vitest';
import { loadOutageText, outageCauseOf, returnsText, unavailableText } from './outage-cause';

// Ein Satz je Ursache: Ohne Verbindung liegt es am Netz vor Ort, bei gestörtem Server nicht. Die Texte nennen deshalb
// nie „ohne Verbindung“, wenn der Server antwortet, aber gestört ist.

describe('outageCauseOf', () => {
  it('unterscheidet gestört von allem anderen', () => {
    expect(outageCauseOf('degraded')).toBe('degraded');
    expect(outageCauseOf('offline')).toBe('offline');
    expect(outageCauseOf('checking')).toBe('offline');
  });
});

describe('unavailableText', () => {
  it('nennt ohne Verbindung die Verbindung', () => {
    expect(unavailableText('Liefergebiet', 'offline')).toBe(
      'Liefergebiet ohne Verbindung nicht verfügbar',
    );
  });

  it('nennt bei gestörtem Server den Server', () => {
    expect(unavailableText('Liefergebiet', 'degraded')).toBe(
      'Server gestört: Liefergebiet nicht verfügbar',
    );
  });
});

describe('returnsText', () => {
  it('sagt je Ursache, wann es weitergeht', () => {
    expect(returnsText('offline')).toBe('sobald die Verbindung wieder da ist');
    expect(returnsText('degraded')).toBe('sobald der Server wieder antwortet');
  });
});

describe('loadOutageText', () => {
  const menu = { name: 'Die Karte', plural: false, pronoun: 'Sie' } as const;
  const figures = { name: 'Die Tageszahlen', plural: true, pronoun: 'Sie' } as const;

  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', () => {
    expect(loadOutageText(menu, 'offline')).toBe(
      'Die Karte lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da ist.',
    );
    expect(loadOutageText(figures, 'offline')).toBe(
      'Die Tageszahlen laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
    );
  });

  it('nennt bei gestörtem Server den Server', () => {
    expect(loadOutageText(menu, 'degraded')).toBe(
      'Die Karte lädt gerade nicht: Der Server ist gestört. Sie kommt, sobald er wieder antwortet.',
    );
    expect(loadOutageText(figures, 'degraded')).toBe(
      'Die Tageszahlen laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
    );
  });
});
