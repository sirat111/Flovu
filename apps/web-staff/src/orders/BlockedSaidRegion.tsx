import { AccessLockToast } from '../operator/AccessLockToast';
import type { BlockedSaid } from './end-actions';

// Ansage-Region eines Dialogs für den Sperr-Grund: steht ab dem ersten Zeichnen leer im Baum, damit der
// Vorleser den Eintrag hört, und innerhalb des Dialogs, weil die Ansage der Hülle außerhalb von
// `aria-modal` liegt. Der sichtbare Grund (`.blocked`) spricht nicht selbst; so ist er nur einmal zu hören. Die Sperre
// des Betreiber-Zugriffs steht nicht am Ort: Sie zeigt beim Tipp zusätzlich kurz ein Toast.

export function BlockedSaidRegion({ said }: { readonly said: BlockedSaid | null }) {
  return (
    <>
      <p className="visually-hidden" role="status">
        {said === null ? null : <span key={said.id}>{said.text}</span>}
      </p>
      <AccessLockToast said={said} />
    </>
  );
}
