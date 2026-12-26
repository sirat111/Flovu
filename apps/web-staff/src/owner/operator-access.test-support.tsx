import { render, type RenderResult } from '@testing-library/react';
import { expect } from 'vitest';
import type { ReactNode } from 'react';
import {
  OperatorPermissionSchema,
  type OperatorPermission,
  type OperatorSessionInfo,
} from '@fluvo/schemas';
import { AccessBanner } from '../operator/AccessBanner';
import { ACCESS_REASON_ID, WriteLockProvider } from '../operator/write-lock';

// Seiten des Inhaber-Bereichs im Betreiber-Zugriff (ADR 0075): alles lesbar, jede ändernde Handlung sichtbar gesperrt,
// fokussierbar, mit Grund; ein Tipp schickt nichts. Der Grund steht genau einmal sichtbar da: unter dem Seitentitel; die
// gesperrten Knöpfe verweisen darauf. Der Balken des Zugriffs nennt ihn nicht. Ein offenes Blatt trägt den Grund einmal
// selbst in seinem Kopf (`.sheet__access`), denn hinter ihm ist die Seite `inert` und auf dem Handy verdeckt;
// gesperrte Elemente im Blatt verweisen dorthin. Sichtbar steht er dort nur, wenn das Blatt die volle Breite hat
// (styles.css); jsdom rechnet keine Media Query, hier gilt der breite Bildschirm.

export const LOCK_REASON = 'Im Betreiber-Zugriff gesperrt.';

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

// Sperre und Balken, wie die App sie im Zugriff um eine Seite legt. Ohne `permissions` ist alles gesperrt.
export function LockedAccess({
  permissions,
  children,
}: {
  readonly permissions?: readonly OperatorPermission[] | undefined;
  readonly children: ReactNode;
}) {
  return (
    <WriteLockProvider locked permissions={permissions} reasonOnPage>
      <AccessBanner
        session={SESSION}
        ending="idle"
        endsSoon={false}
        returnsAfterEnd={false}
        onEnd={NO_END}
      />
      {children}
    </WriteLockProvider>
  );
}

export function renderLocked(
  ui: ReactNode,
  permissions?: readonly OperatorPermission[],
): RenderResult {
  return render(<LockedAccess permissions={permissions}>{ui}</LockedAccess>);
}

// Alle Befugnisse außer den genannten: Damit bleibt eine Seite zu, die an einer davon hängt.
export function allPermissionsBut(
  ...missing: readonly OperatorPermission[]
): readonly OperatorPermission[] {
  return OperatorPermissionSchema.options.filter((permission) => !missing.includes(permission));
}

// Die Seite oder das Blatt ist offen: kein Sperrgrund unter dem Titel, keiner im Kopf eines Blatts, keiner am Ort; kein
// Knopf nennt ihn, kein Verweis führt ins Leere.
export function expectOpen(scope: HTMLElement = document.body): void {
  expect(document.getElementById(ACCESS_REASON_ID)).toBeNull();
  expect(scope.querySelectorAll(SHEET_REASON)).toHaveLength(0);
  expect(scope.querySelectorAll('.page__access, .blocked--info')).toHaveLength(0);
  expect(scope.textContent).not.toContain(LOCK_REASON);
  expectReferencesResolve(scope);
}

// Jede ID in `aria-describedby` und `aria-labelledby` steht genau einmal im Dokument.
export function expectReferencesResolve(scope: HTMLElement = document.body): void {
  for (const attribute of ['aria-describedby', 'aria-labelledby']) {
    for (const element of scope.querySelectorAll(`[${attribute}]`)) {
      const ids = (element.getAttribute(attribute) ?? '').split(' ').filter(Boolean);
      for (const id of ids) {
        expect(document.querySelectorAll(`[id="${id}"]`), `${attribute} → ${id}`).toHaveLength(1);
      }
    }
  }
}

// Wie die App im Zugriff die Annahme umgibt: ohne gemeinsame Stelle, der Grund steht am Ort. Ohne `permissions` ist alles
// gesperrt.
export function renderInAnnahme(
  ui: ReactNode,
  permissions?: readonly OperatorPermission[],
): RenderResult {
  return render(
    <WriteLockProvider locked permissions={permissions}>
      {ui}
    </WriteLockProvider>,
  );
}

// Gesperrt, fokussierbar, der Grund steht sichtbar direkt über der Handlung, in der Farbe eines Hinweises; der Verweis
// führt genau dorthin.
export function expectLockedAtPlace(button: HTMLElement): void {
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
  const line = button.closest('.access-lock')?.querySelector(':scope > .blocked--info');
  expect(line?.textContent).toBe(LOCK_REASON);
  const ids = (button.getAttribute('aria-describedby') ?? '').split(' ');
  expect(ids).toContain(line?.id);
  for (const id of ids) expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
}

// Der zweite Satz einer Seite, auf der im Zugriff nie etwas offen ist, unter dem Sperrgrund im selben Hinweis.
export function pageReasonDetail(): string | undefined {
  return pageReason().querySelector('b + span')?.textContent;
}

function pageReason(): HTMLElement {
  const note = document.getElementById(ACCESS_REASON_ID);
  if (note === null) throw new Error('Grund unter dem Seitentitel fehlt');
  return note;
}

// Der Text, den ein Element über `aria-describedby` nennt.
export function describedText(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

// Gesperrt mit Grund: `aria-disabled`, nie `disabled`, fokussierbar, der Grund ist verbunden (Seitentitel oder Kopf
// des Blatts, `expectVisibleReason`).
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
// auf den Grund unter dem Seitentitel, in einem Blatt auf dessen eigenen Text im Kopf. Nie auf ein Ziel hinter `inert`, wenn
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
    expect(note).toBe(pageReason());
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

// In Ruhe steht der Grund genau einmal sichtbar da, direkt unter dem Seitentitel; keine Zeile am Ort wiederholt ihn.
export function expectReasonOnlyUnderTitle(): void {
  expect(visibleReasonCount()).toBe(1);
  expect(visibleReasonCount(pageReason())).toBe(1);
  expect(pageReason().previousElementSibling?.querySelector('h1')).not.toBeNull();
  expect(document.querySelectorAll('.blocked')).toHaveLength(0);
}

// Ein Feld, das im Zugriff nur zeigt, was gespeichert ist.
export function expectReadOnly(field: HTMLElement): void {
  expect(field.hasAttribute('readonly')).toBe(true);
  expect(field.hasAttribute('disabled')).toBe(false);
}
