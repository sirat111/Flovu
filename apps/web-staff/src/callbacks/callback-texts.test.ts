import { describe, expect, it } from 'vitest';
import { CALLBACK_REASONS } from '@fluvo/schemas';
import { ticket } from './callback.test-support';
import {
  REASON_TEXT,
  ageText,
  offlineText,
  openCountText,
  phoneText,
  resolvedText,
  telHref,
  ticketTitle,
} from './callback-texts';

const TIMEZONE = 'Europe/Berlin';
const AT = '2026-10-06T17:24:00.000Z'; // Dienstag, 19:24

function minutesLater(minutes: number): number {
  return Date.parse(AT) + minutes * 60_000;
}

describe('Texte der Rückruf-Zettel', () => {
  it('hat für jeden Grund des Servers einen eigenen Text', () => {
    const texts = CALLBACK_REASONS.map((reason) => REASON_TEXT[reason]);
    expect(texts.every((text) => text.length > 0)).toBe(true);
    expect(new Set(texts).size).toBe(CALLBACK_REASONS.length);
  });

  it.each([
    [-2, 'seit eben'],
    [0, 'seit eben'],
    [1, 'seit 1 Min'],
    [59, 'seit 59 Min'],
    [60, 'seit 1 Std'],
    [23 * 60 + 59, 'seit 23 Std'],
    [24 * 60, 'seit 1 Tag'],
    [3 * 24 * 60, 'seit 3 Tagen'],
  ])('nennt nach %i Minuten „%s“', (minutes, text) => {
    expect(ageText(AT, minutesLater(minutes))).toBe(text);
  });

  it('nennt im Titel am selben Tag nur die Uhrzeit, danach auch den Tag', () => {
    expect(ticketTitle(AT, minutesLater(5), TIMEZONE)).toBe('Rückruf von 19:24');
    // 00:10 am nächsten Kalendertag im Restaurant
    expect(ticketTitle(AT, minutesLater(286), TIMEZONE)).toBe('Rückruf von Di 6.10., 19:24');
  });

  it('nennt bei erledigten heute, gestern oder den Tag', () => {
    expect(resolvedText(AT, minutesLater(5), TIMEZONE)).toBe('erledigt heute 19:24');
    expect(resolvedText(AT, minutesLater(24 * 60), TIMEZONE)).toBe('erledigt gestern 19:24');
    expect(resolvedText(AT, minutesLater(3 * 24 * 60), TIMEZONE)).toBe('erledigt Di 6.10., 19:24');
  });

  // Zum Abtippen: in Deutschland mit führender Null; ohne Trennung in Vierergruppen.
  it.each([
    ['+49 30 23125 021', '030 23125 021'],
    ['+493023125021', '0302 3125 021'],
    ['03023125021', '0302 3125 021'],
    ['+491713920012', '0171 3920 012'],
    ['+431231234567', '+4312 3123 4567'],
    ['017139200123', '0171 3920 0123'],
    ['030 23125-021', '030 23125-021'],
    [null, 'Keine Nummer'],
  ])('zeigt %s als „%s“', (phone, text) => {
    expect(phoneText(phone)).toBe(text);
  });

  it('wählt die Nummer, wie sie am Zettel steht, ohne Trennzeichen', () => {
    expect(telHref('+49 (30) 23125-021')).toBe('tel:+493023125021');
  });

  it('zählt in Worten', () => {
    expect(openCountText(1)).toBe('1 offener Rückruf');
    expect(openCountText(4)).toBe('4 offene Rückrufe');
  });

  it('sagt ohne Verbindung, was nicht geht und ob Zurückrufen geht', () => {
    expect(offlineText(ticket(1, { draft: {} }))).toBe(
      'Keine Verbindung: Übernehmen und Erledigen gehen erst wieder mit Internet. Zurückrufen geht.',
    );
    expect(offlineText(ticket(1, { callback_phone: null }))).toBe(
      'Keine Verbindung: Erledigen geht erst wieder mit Internet.',
    );
  });

  it('nennt bei gestörtem Server den Server, nicht das Internet', () => {
    expect(offlineText(ticket(1, { draft: {} }), true, 'degraded')).toBe(
      'Server gestört: Übernehmen und Erledigen gehen erst wieder, wenn der Server antwortet. Zurückrufen geht.',
    );
  });
});
