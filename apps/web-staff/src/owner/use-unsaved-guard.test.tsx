import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { answer, question } from './unsaved-question.test-support';
import { useUnsavedGuard } from './use-unsaved-guard';

// Der Baustein allein; an jedem echten Blatt prüfen ihn `unsaved-input.sheets.test.tsx` und
// `unsaved-input.inner-forms.test.tsx`.

function Sheet({
  dirty,
  row = true,
  onClose,
}: {
  readonly dirty: boolean;
  readonly row?: boolean;
  readonly onClose: () => void;
}) {
  const unsaved = useUnsavedGuard({ dirty, onClose });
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
