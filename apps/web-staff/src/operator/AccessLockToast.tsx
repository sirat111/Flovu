import { useState } from 'react';
import { Toast } from '../orders/Toast';
import { useReasonIsShared, WRITE_LOCK_REASON } from './write-lock';

// Tipp auf Gesperrtes im Betreiber-Zugriff (ADR 0075), wo der Grund an einer gemeinsamen Stelle steht (Seitentitel, Kopf
// des Blatts) und gerade nicht im Bild sein muss: Angesagt wird er in der Status-Region, sichtbar nennt ihn kurz ein
// Toast, für Vorleser ausgeblendet, damit er einmal zu hören ist. Steht der Grund am Ort, braucht es ihn nicht. Jede neue
// Ansage (`said.id`) zeigt ihn neu.
export function AccessLockToast({
  said,
}: {
  readonly said: { readonly id: number; readonly text: string } | null;
}) {
  const shared = useReasonIsShared();
  if (!shared || said === null || said.text !== WRITE_LOCK_REASON) return null;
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
