import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { answer, question } from './unsaved-question.test-support';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { InnerFormsProvider, useInnerForm, useUnsavedGuard } from './use-unsaved-guard';

// Der Baustein allein; an jedem echten Blatt prüfen ihn `unsaved-input.sheets.test.tsx` und
// `unsaved-input.inner-forms.test.tsx`.

function Sheet({
  dirty,
  saving = false,
  row = true,
  onClose,
}: {
  readonly dirty: boolean;
  readonly saving?: boolean;
  readonly row?: boolean;
  readonly onClose: () => void;
}) {
  const unsaved = useUnsavedGuard({ dirty, saving, onClose });
  return (
    <>
      <div role="dialog" aria-label="Blatt" inert={unsaved.asking}>
        <button type="button" className="sheet__close" onClick={unsaved.close}>
          Zurück
        </button>
        {row ? <input aria-label="Zeile" /> : null}
      </div>
      {unsaved.question}
    </>
  );
}

const escape = () => fireEvent.keyDown(document.body, { key: 'Escape' });

describe('useUnsavedGuard', () => {
  it('stellt den Fokus auf „Zurück“, wenn das zuletzt bediente Feld inzwischen fehlt', () => {
    const { rerender } = render(<Sheet dirty onClose={vi.fn()} />);
    screen.getByLabelText('Zeile').focus();
    escape();
    rerender(<Sheet dirty row={false} onClose={vi.fn()} />);
    answer('Weiter bearbeiten');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Zurück' }));
  });

  it('schließt mit Escape auf der Rückfrage nur sie', () => {
    const onClose = vi.fn();
    render(<Sheet dirty onClose={onClose} />);
    escape();
    expect(question()).not.toBeNull();
    escape();
    expect(question()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('setzt den Fokus auf die Frage, damit sie vorgelesen wird, und nennt „Weiter bearbeiten“ zuerst', () => {
    render(<Sheet dirty onClose={vi.fn()} />);
    escape();
    const asked = question();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Eingabe verwerfen?' }),
    );
    const buttons = [...(asked?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(buttons).toEqual(['Weiter bearbeiten', 'Verwerfen']);
  });

  it('schließt nach „Verwerfen“ genau einmal', () => {
    const onClose = vi.fn();
    render(<Sheet dirty onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    answer('Verwerfen');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });
});

function InnerForm({ dirty, saving }: { readonly dirty: boolean; readonly saving: boolean }) {
  useInnerForm({ open: true, dirty, saving, cancel: vi.fn() });
  return null;
}

function SheetWithInnerForm(props: { readonly dirty: boolean; readonly saving: boolean }) {
  const guard = useUnsavedGuard({ dirty: false, onClose: vi.fn() });
  return (
    <InnerFormsProvider guard={guard}>
      <InnerForm {...props} />
    </InnerFormsProvider>
  );
}

function SheetWithStep({
  saving,
  onCancel,
}: {
  readonly saving: boolean;
  readonly onCancel: () => void;
}) {
  const guard = useUnsavedGuard({
    dirty: false,
    saving,
    onClose: vi.fn(),
    step: { open: true, dirty: true, saving, cancel: onCancel },
  });
  return <>{guard.question}</>;
}

describe('useUnsavedGuard: inneres Formular derselben Komponente', () => {
  it('fragt nach Getipptem, aber nicht, solange es gespeichert wird', () => {
    const holds = createWorkHolds();
    const onCancel = vi.fn();
    const sheet = (saving: boolean) => (
      <WorkHoldsProvider value={holds}>
        <SheetWithStep saving={saving} onCancel={onCancel} />
      </WorkHoldsProvider>
    );
    const { rerender } = render(sheet(true));
    escape();
    expect(question()).toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
    // Ungespeichert ist es trotzdem.
    expect(holds.hasInput()).toBe(true);

    rerender(sheet(false));
    escape();
    expect(question()).not.toBeNull();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

// Endet der Betreiber-Zugriff, sagt seine Endseite, ob dabei Getipptes verloren ging.
describe('useUnsavedGuard: was als offene Eingabe zählt', () => {
  it('Getipptes, auch solange es gespeichert wird; gefragt wird dabei nicht', () => {
    const holds = createWorkHolds();
    const onClose = vi.fn();
    const sheet = (dirty: boolean, saving: boolean) => (
      <WorkHoldsProvider value={holds}>
        <Sheet dirty={dirty} saving={saving} onClose={onClose} />
      </WorkHoldsProvider>
    );
    const { rerender, unmount } = render(sheet(false, false));
    expect(holds.hasInput()).toBe(false);
    rerender(sheet(true, false));
    expect(holds.hasInput()).toBe(true);

    rerender(sheet(true, true));
    expect(holds.hasInput()).toBe(true);
    escape();
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
    expect(holds.hasInput()).toBe(false);
  });

  it('auch Getipptes in einem Formular innerhalb des Blatts', () => {
    const holds = createWorkHolds();
    const sheet = (dirty: boolean, saving: boolean) => (
      <WorkHoldsProvider value={holds}>
        <SheetWithInnerForm dirty={dirty} saving={saving} />
      </WorkHoldsProvider>
    );
    const { rerender } = render(sheet(false, false));
    expect(holds.hasInput()).toBe(false);
    rerender(sheet(true, false));
    expect(holds.hasInput()).toBe(true);
    rerender(sheet(true, true));
    expect(holds.hasInput()).toBe(true);
  });
});
