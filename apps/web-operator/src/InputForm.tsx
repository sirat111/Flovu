import type { FormHTMLAttributes } from 'react';
import { refusedFate, usePart, type Attempts } from './unsaved-input';

interface FormInput {
  // Unterscheidet sich vom Stand beim Öffnen und ist noch nicht gespeichert.
  readonly changed: boolean;
  // Unterwegs zum Server: Weggehen verliert dann nichts mehr und fragt nicht.
  readonly saving?: boolean;
  // Fehlt nur bei Formularen, die nichts speichern.
  readonly attempts?: Attempts;
}

const NEVER_TRIED: Attempts = { doubtful: false };

// Der eine Rahmen für Formulare hinter der Anmeldung: Er meldet, ob etwas geändert ist; dann fragt jeder Weg hinaus erst
// nach (`leave-question.tsx`). `test/forms-guarded.test.ts` prüft, dass kein Formular ohne ihn auskommt.
export function InputForm({
  changed,
  saving = false,
  attempts = NEVER_TRIED,
  children,
  ...form
}: Omit<FormHTMLAttributes<HTMLFormElement>, 'method' | 'noValidate'> & FormInput) {
  const typed = changed && !saving;
  usePart(() => ({
    typed,
    fate: typed || attempts.doubtful ? refusedFate(attempts) : 'none',
  }));
  return (
    // `post`: Auch ohne laufendes Skript geriete keine Eingabe in die Adresse.
    <form {...form} method="post" noValidate>
      {children}
    </form>
  );
}
