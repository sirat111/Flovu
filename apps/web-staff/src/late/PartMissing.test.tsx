import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeUpdateStatus } from '../../test/update-status-double';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { WriteLockProvider } from '../operator/write-lock';
import { UpdateStatusContext } from '../pwa/AppVersionNote';
import { WorkHoldsProvider, createWorkHolds } from '../pwa/work-holds';
import { PartMissing, SAY_DELAY_MS, type PartMissingProps } from './PartMissing';

// Ein Teil der App kam nicht an, etwa weil der Server inzwischen eine neue Fassung hat: Die Seite sagt es, statt weiß zu
// bleiben, nennt den nächsten Schritt je nach Lage und lädt nie über eine offene Eingabe hinweg neu.

const TITLE = '„Neue Bestellung“ lädt gerade nicht.';
const RETRY = 'Erneut versuchen';
const RELOAD = 'App neu laden';
const MEANWHILE = 'Neue Bestellungen solange auf Papier aufnehmen.';
const PAPER = /auf Papier/;

function show({
  meanwhile = false,
  inAccess = false,
  openIn = 'Übersicht',
}: { meanwhile?: boolean; inAccess?: boolean; openIn?: PartMissingProps['openIn'] } = {}) {
  const holds = createWorkHolds();
  const update = fakeUpdateStatus();
  const onRetry = vi.fn();
  const tree = (connection: ConnectionStatus) => (
    <WorkHoldsProvider value={holds}>
      <UpdateStatusContext value={update}>
        <WriteLockProvider locked={inAccess}>
          <button type="button">Leiste</button>
          <PartMissing
            title={TITLE}
            connection={connection}
            {...(meanwhile ? { meanwhile: MEANWHILE } : {})}
            openIn={openIn}
            onRetry={onRetry}
          />
        </WriteLockProvider>
      </UpdateStatusContext>
    </WorkHoldsProvider>
  );
  const view = render(tree('online'));
  return {
    holds,
    update,
    onRetry,
    unmount: view.unmount,
    connection: (next: ConnectionStatus) => view.rerender(tree(next)),
  };
}

const said = () => document.querySelector('[aria-live="polite"]')?.textContent ?? null;
const button = (name: string) => screen.queryByRole('button', { name });

afterEach(() => {
  vi.useRealTimers();
});

describe('PartMissing', () => {
  it('sagt, was fehlt, mit dem Fokus auf der Überschrift, und bietet beide Wege an', () => {
    const { onRetry } = show();

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: TITLE }));
    expect(button(RELOAD)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('verlangt nach einer neuen Fassung, solange sie dasteht', () => {
    const { update, unmount } = show();
    expect(update.needed()).toBe(1);
    unmount();
    expect(update.needed()).toBe(0);
  });

  it('nennt die Störung, bietet dann kein Neuladen an und versucht es bei der Rückkehr einmal selbst', () => {
    const { connection, onRetry } = show({ meanwhile: true });
    // Auch mit Verbindung: Am Telefon wartet vielleicht jemand.
    expect(screen.getByText(PAPER)).toBeDefined();

    connection('offline');
    expect(screen.getByText(/sobald wieder Internet da ist/)).toBeDefined();
    expect(screen.getByText(PAPER)).toBeDefined();
    expect(button(RELOAD)).toBeNull();
    expect(button(RETRY)).toBeNull();

    connection('degraded');
    expect(screen.getByText(/sobald der Server wieder antwortet/)).toBeDefined();
    connection('checking');
    expect(button(RELOAD)).toBeNull();
    expect(screen.getByText(/Verbindung wird geprüft/)).toBeDefined();
    expect(screen.queryByText(/offen ist/)).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();

    connection('online');
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('nennt den Handgriff solange nur, wo es einen gibt, und nie im Betreiber-Zugriff', () => {
    const owner = show();
    owner.connection('offline');
    expect(screen.queryByText(PAPER)).toBeNull();
    owner.unmount();

    const operator = show({ meanwhile: true, inAccess: true });
    operator.connection('offline');
    expect(screen.queryByText(PAPER)).toBeNull();
  });

  it('bietet kein Neuladen an, solange etwas offen ist, und sagt es, wenn eine neue Fassung wartet', () => {
    const { holds, update } = show();
    let release: () => void = () => undefined;
    act(() => {
      release = holds.hold();
    });
    expect(button(RELOAD)).toBeNull();
    expect(button(RETRY)).not.toBeNull();
    // Auch eine klingelnde Bestellung zählt als offen: Der fehlende Knopf bliebe sonst unerklärt.
    expect(screen.getByText(/Neu laden geht erst, wenn nichts mehr offen ist/)).toBeDefined();

    act(() => update.set({ waitingWhileBusy: true }));
    expect(screen.getByText(/sobald nichts mehr offen ist/)).toBeDefined();

    act(() => release());
    expect(button(RELOAD)).not.toBeNull();
  });

  it('nennt, wo Offenes steht: Eine Störung hinterlässt einen Haken, den man auf der Seite nicht sieht', () => {
    const { holds, update } = show({ openIn: 'Annahme' });
    act(() => void holds.hold());
    const where = /in der Annahme: .*„Übergaben nachgetragen“/;
    expect(screen.getByText(where)).toBeDefined();
    act(() => update.set({ waitingWhileBusy: true }));
    expect(screen.getByText(where)).toBeDefined();
  });

  it('sagt dem Vorleser den nächsten Schritt, und den Titel dazu, wenn der Fokus woanders steht', () => {
    vi.useFakeTimers();
    const first = show();
    // Die Region steht zuerst leer da: Was mit ihr zusammen erscheint, liest ein Vorleser nicht vor.
    expect(said()).toBe('');
    act(() => void vi.advanceTimersByTime(SAY_DELAY_MS));
    expect(said()).toMatch(/^Bitte noch einmal versuchen/);
    first.unmount();

    const second = show();
    act(() => screen.getByRole('button', { name: 'Leiste' }).focus());
    act(() => void vi.advanceTimersByTime(SAY_DELAY_MS));
    expect(said()).toContain(TITLE);
    expect(said()).toMatch(/Bitte noch einmal versuchen/);
    // Die Störung und das Papier sagen die Bildschirme selbst; von hier kommt nur, wie es weitergeht.
    second.connection('offline');
    act(() => void vi.advanceTimersByTime(SAY_DELAY_MS));
    expect(said()).toMatch(/lädt, sobald wieder Internet da ist\.$/);
    expect(said()).not.toMatch(/Keine Verbindung|Papier/);
    second.connection('online');
    // Dass die App neu lädt, sagen die Bildschirme selbst.
    act(() => second.update.set({ reloadSoon: true }));
    act(() => void vi.advanceTimersByTime(SAY_DELAY_MS));
    expect(said()).toBe('');
  });

  it('sagt, wenn die App gleich selbst neu lädt', () => {
    const { update } = show();
    act(() => update.set({ reloadSoon: true }));
    expect(screen.getByText('Die App lädt gleich neu.')).toBeDefined();
  });

  it('kommt ohne Fassungs-Dienst aus', () => {
    render(
      <PartMissing
        title={TITLE}
        connection="online"
        openIn="Übersicht"
        onRetry={() => undefined}
      />,
    );
    expect(button(RETRY)).not.toBeNull();
  });
});
