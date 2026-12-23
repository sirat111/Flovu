import { render, type RenderResult } from '@testing-library/react';
import { expect } from 'vitest';
import type { ReactNode } from 'react';
import type { OperatorSessionInfo } from '@fluvo/schemas';
import { AccessBanner } from '../operator/AccessBanner';
import { WriteLockProvider } from '../operator/write-lock';

// Seiten des Inhaber-Bereichs im Betreiber-Zugriff (ADR 0075): alles lesbar, jede ändernde Handlung sichtbar gesperrt,
// fokussierbar, mit Grund; ein Tipp schickt nichts. Der Grund steht genau einmal sichtbar da: im Balken des Zugriffs,
// der in der App über jeder Seite steht; die gesperrten Knöpfe verweisen darauf. Ein offenes Blatt trägt den Grund
// einmal selbst in seinem Kopf (`.sheet__access`), denn hinter ihm ist der Balken `inert` und auf dem Handy verdeckt;
// gesperrte Elemente im Blatt verweisen dorthin. Sichtbar steht er dort nur, wenn das Blatt die volle Breite hat
// (styles.css); jsdom rechnet keine Media Query, hier gilt der breite Bildschirm.

export const LOCK_REASON = 'Im Betreiber-Zugriff nur ansehen.';

const SESSION: OperatorSessionInfo = {
  access: 'operator',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a093',
  role: 'owner',
  restaurant: { name: 'Pizzeria Beispiel (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
  access_started_at: '2026-10-06T10:00:00.000Z',
  access_ends_at: '2026-10-06T11:00:00.000Z',
};

const NO_END = () => undefined;

// Sperre und Balken, wie die App sie im Zugriff um eine Seite legt.
export function LockedAccess({ children }: { readonly children: ReactNode }) {
  return (
    <WriteLockProvider locked>
      <AccessBanner session={SESSION} ending="idle" returnsAfterEnd={false} onEnd={NO_END} />
      {children}
    </WriteLockProvider>
  );
}

export function renderLocked(ui: ReactNode): RenderResult {
  return render(<LockedAccess>{ui}</LockedAccess>);
}

function accessBanner(): HTMLElement {
  const banner = document.querySelector('section[aria-label="Betreiber-Zugriff"]');
  if (!(banner instanceof HTMLElement)) throw new Error('Balken des Zugriffs fehlt');
  return banner;
}

// Der Text, den ein Element über `aria-describedby` nennt.
export function describedText(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

// Gesperrt mit Grund: `aria-disabled`, nie `disabled`, fokussierbar, der Grund ist verbunden (Balken oder Kopf des
// Blatts, `expectVisibleReason`).
export function expectLockedWithReason(button: HTMLElement): void {
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
  button.focus();
  expect(document.activeElement).toBe(button);
  expectVisibleReason(button);
}

// Der Grund im Kopf eines Blatts; auf breitem Bildschirm nur für Vorleser.
const SHEET_REASON = '.sheet__access';

// Die Texte des Grunds, die zu genau diesem Blatt gehören (nicht zu einem Blatt darin).
export function sheetReasons(sheet: Element): HTMLElement[] {
  return [...sheet.querySelectorAll<HTMLElement>(SHEET_REASON)].filter(
    (note) => note.closest('[role="dialog"]') === sheet,
  );
}

// Das Element verweist über `aria-describedby` auf den Grund, an genau einer Stelle im Dokument: außerhalb eines Blatts
// auf den Balken des Zugriffs, in einem Blatt auf dessen eigenen Text im Kopf. Nie auf ein Ziel hinter `inert`, wenn
// das Element selbst bedienbar ist.
export function expectVisibleReason(element: HTMLElement): void {
  expect(describedText(element)).toContain(LOCK_REASON);
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  const notes = ids
    .map((id) => document.getElementById(id))
    .filter((note) => note !== null && note.textContent.includes(LOCK_REASON));
  expect(notes).toHaveLength(1);
  const [note] = notes;
  if (note === undefined || note === null) throw new Error('Grund fehlt');
  expect(document.querySelectorAll(`[id="${note.id}"]`)).toHaveLength(1);
  const sheet = element.closest('[role="dialog"]');
  if (sheet === null) {
    expect(accessBanner().contains(note)).toBe(true);
  } else {
    expect(note.closest('[role="dialog"]')).toBe(sheet);
    expect(sheetReasons(sheet)).toEqual([note]);
  }
  if (element.closest('[inert]') === null) expect(note.closest('[inert]')).toBeNull();
  expect(note.closest('[hidden], .visually-hidden')).toBeNull();
}

// Wie oft der Grund sichtbar dasteht: Text in Vorleser-Regionen (`.visually-hidden`), Verborgenes und der Grund im Kopf
// eines Blatts (auf breitem Bildschirm nur für Vorleser) zählen nicht.
export function visibleReasonCount(scope: HTMLElement = document.body): number {
  const copy = scope.cloneNode(true);
  if (!(copy instanceof HTMLElement)) throw new Error('Kopie fehlt');
  for (const hidden of copy.querySelectorAll(`.visually-hidden, [hidden], ${SHEET_REASON}`)) {
    hidden.remove();
  }
  return copy.textContent.split(LOCK_REASON).length - 1;
}

// In Ruhe steht der Grund genau einmal sichtbar da, im Balken; keine rote Zeile (`.blocked`) wiederholt ihn.
export function expectReasonOnlyInBanner(): void {
  expect(visibleReasonCount()).toBe(1);
  expect(visibleReasonCount(accessBanner())).toBe(1);
  expect(document.querySelectorAll('.blocked')).toHaveLength(0);
}

// Ein Feld, das im Zugriff nur zeigt, was gespeichert ist.
export function expectReadOnly(field: HTMLElement): void {
  expect(field.hasAttribute('readonly')).toBe(true);
  expect(field.hasAttribute('disabled')).toBe(false);
}
