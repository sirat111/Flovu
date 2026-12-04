// Testhelfer: zeichnet jeden Text auf, der in eine Live-Region der Seite kommt (hinzugefügte Knoten,
// geänderter Text) — auch die Wiederholung desselben Textes. Die immer eingehängte Ansage-Region der Hülle
// (`.shell__sr`) zählt nicht mit: geprüft wird, was die Seite zusätzlich sagt. Der Rückgabewert liefert den
// Stand bis jetzt und zeichnet weiter auf, ist also auch innerhalb von `waitFor` aufrufbar.

export interface LiveEntry {
  readonly text: string;
  // Aus einer drängenden Region (`role="alert"` oder `aria-live="assertive"`).
  readonly alert: boolean;
}

// Selektor aller Live-Regionen.
export const LIVE_REGION = '[aria-live], [role="status"], [role="alert"]';

export function recordLiveEntries(): () => LiveEntry[] {
  const said: LiveEntry[] = [];
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      const element =
        record.target instanceof Element ? record.target : record.target.parentElement;
      const live = element?.closest(LIVE_REGION) ?? null;
      if (live === null || live.classList.contains('shell__sr')) continue;
      const alert =
        live.getAttribute('role') === 'alert' || live.getAttribute('aria-live') === 'assertive';
      const nodes = record.type === 'characterData' ? [record.target] : [...record.addedNodes];
      for (const node of nodes) {
        const text = node.textContent ?? '';
        if (text.trim() !== '') said.push({ text, alert });
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return () => {
    collect(observer.takeRecords());
    return [...said];
  };
}

export function recordLiveTexts(): () => string[] {
  const entries = recordLiveEntries();
  return () => entries().map((entry) => entry.text);
}

// Drängende Regionen, die ein Vorleser gerade hören kann: nicht verborgen, nicht inert und, solange ein modaler Dialog
// offen ist, im obersten davon (`aria-modal` blendet alles außerhalb aus). Oberster ist der letzte nicht verborgene,
// nicht inerte modale Dialog im Baum.
export function audibleAlerts(root: ParentNode = document): HTMLElement[] {
  const shut = '[hidden], [inert], [aria-hidden="true"]';
  const modals = [...root.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(
    (modal) => modal.closest(shut) === null,
  );
  const top = modals[modals.length - 1];
  return [...root.querySelectorAll<HTMLElement>('[role="alert"], [aria-live="assertive"]')].filter(
    (region) => region.closest(shut) === null && (top === undefined || top.contains(region)),
  );
}
