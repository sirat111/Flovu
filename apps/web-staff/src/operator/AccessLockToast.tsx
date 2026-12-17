import { useState } from 'react';
import { Toast } from '../orders/Toast';
import { useWriteLock } from './write-lock';

// Tipp auf Gesperrtes in einem Blatt im Betreiber-Zugriff (ADR 0075): Angesagt wird der Grund in der Status-Region des
// Blatts, die nur Vorleser hören. Sichtbar nennt ihn kurz ein Toast über dem Blatt, wie im Inhaber-Bereich; für
// Vorleser ausgeblendet, damit er einmal zu hören ist. Andere Sperrgründe stehen sichtbar am Ort und brauchen ihn nicht.
// Jede neue Ansage (`said.id`) zeigt ihn neu.
export function AccessLockToast({
  said,
}: {
  readonly said: { readonly id: number; readonly text: string } | null;
}) {
  const lock = useWriteLock();
  if (said === null || lock === null || said.text !== lock) return null;
  return <BriefToast key={said.id} text={said.text} />;
}

function BriefToast({ text }: { readonly text: string }) {
  const [shown, setShown] = useState(true);
  return shown ? (
    <div aria-hidden="true">
      <Toast text={text} onDone={() => setShown(false)} />
    </div>
  ) : null;
}
