import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerOffer } from '@fluvo/schemas';
import { emptyForm, formOf, withoutFormError, type OfferForm } from './offer-form';
import { liveConflicts, NO_CONFLICTS, type Conflicts } from './offer-merge';
import { editKey, KEYS, unreadableKey } from './offer-sheet-text';

// Welches Blatt offen ist und wohin der Fokus beim Öffnen und Schließen geht: das Formular zum Anlegen oder Ändern
// (mit der Rückfrage beim Entfernen) oder die Rückfrage für ein nicht lesbares Angebot. Escape verlässt zuerst die
// Rückfrage, dann das Blatt; der Fokus geht zurück auf den Knopf, der es geöffnet hat. Solange für das Blatt etwas
// gesendet wird, lässt es sich weder schließen noch durch ein anderes ersetzen: Die Antwort gehört zu ihm. Jedes Blatt
// trägt eine eigene Nummer, damit eine späte Antwort nie in einem anderen landet.

interface SheetBase {
  readonly token: number;
  readonly askError: string | null;
  readonly trigger: string;
}

export type OfferSheetState =
  | (SheetBase & {
      readonly kind: 'form';
      // Womit verglichen wird; `null`: neues Angebot. Beim Öffnen der Stand der Liste, nach einem veralteten Stand
      // oder unklaren Ausgang der neu geladene, dessen nicht angefasste Teile das Formular übernommen hat.
      readonly base: OwnerOffer | null;
      readonly form: OfferForm;
      readonly ask: boolean;
      // Bleibender Hinweis über „Speichern“; verschwindet erst mit dem nächsten Speichern.
      readonly notice: string | null;
      // Felder, die der Inhaber geändert hat und die inzwischen anderswo anders gespeichert sind: der Wert dort.
      readonly conflicts: Conflicts;
      // Anlegen: die geänderte Eingabe, zu der nach einem unklaren Anlegen schon gewarnt wurde.
      readonly warnedInput: string | null;
    })
  | (SheetBase & {
      readonly kind: 'unreadable';
      readonly offerId: string;
      // Nummer in der Liste der nicht lesbaren Angebote, ab 1.
      readonly index: number;
    });

export type FormSheet = Extract<OfferSheetState, { readonly kind: 'form' }>;

export interface OfferSheetInputs {
  readonly requestFocus: (key: string) => void;
  readonly loadMenu: () => Promise<unknown>;
  // Ein neues Blatt ist eine neue Handlung: Hinweise der letzten verschwinden.
  readonly onOpen: () => void;
  // Das Blatt ist zu: Seine letzte Ansage gehört nicht mehr in die Seite.
  readonly onClosed: () => void;
  // Sperrgrund, solange für das offene Blatt gesendet wird; `null`: frei.
  readonly lockedWhy: () => string | null;
  readonly say: (text: string) => void;
}

const formSheet = (token: number, base: OwnerOffer | null, trigger: string): FormSheet => ({
  kind: 'form',
  token,
  base,
  form: base === null ? emptyForm() : formOf(base),
  ask: false,
  askError: null,
  trigger,
  notice: null,
  conflicts: NO_CONFLICTS,
  warnedInput: null,
});

export function useOfferSheet(inputs: OfferSheetInputs) {
  const { requestFocus, say } = inputs;
  const [sheet, setSheet] = useState<OfferSheetState | null>(null);
  const sheetRef = useRef(sheet);
  const tokenRef = useRef(0);
  const inputsRef = useRef(inputs);
  useEffect(() => {
    sheetRef.current = sheet;
    inputsRef.current = inputs;
  });

  // `true`: frei; sonst ist der Grund angesagt.
  const free = () => {
    const why = inputsRef.current.lockedWhy();
    if (why !== null) say(why);
    return why === null;
  };

  const open = (next: (token: number) => OfferSheetState, focus: string, loadMenu: boolean) => {
    if (!free()) return;
    inputs.onOpen();
    tokenRef.current += 1;
    const created = next(tokenRef.current);
    sheetRef.current = created;
    setSheet(created);
    requestFocus(focus);
    if (loadMenu) void inputs.loadMenu();
  };

  const openNew = () => open((token) => formSheet(token, null, KEYS.newOffer), KEYS.name, true);
  const openEdit = (offer: OwnerOffer) =>
    open((token) => formSheet(token, offer, editKey(offer.id)), KEYS.close, true);
  const openUnreadable = (offerId: string, index: number) =>
    open(
      (token) => ({
        kind: 'unreadable',
        token,
        offerId,
        index,
        askError: null,
        trigger: unreadableKey(offerId),
      }),
      KEYS.title,
      false,
    );

  // Ohne Sperre und ohne Fokus: für Antworten, die das Blatt selbst schließen. Mit `token` nur dieses Blatt.
  const drop = useCallback((token?: number) => {
    const current = sheetRef.current;
    if (current === null || (token !== undefined && current.token !== token)) return;
    sheetRef.current = null;
    setSheet(null);
    inputsRef.current.onClosed();
  }, []);

  const close = () => {
    const current = sheetRef.current;
    if (current === null || !free()) return;
    drop();
    requestFocus(current.trigger);
  };

  // Die Nummer des offenen Blatts; `null`: keins.
  const openToken = useCallback(() => sheetRef.current?.token ?? null, []);

  // Nur an dem Blatt mit dieser Nummer; ein anderes bleibt unberührt.
  const update = useCallback((token: number, change: (sheet: FormSheet) => FormSheet) => {
    setSheet((current) =>
      current?.kind === 'form' && current.token === token ? change(current) : current,
    );
  }, []);

  const setAskError = useCallback((token: number, askError: string | null) => {
    setSheet((current) =>
      current !== null && current.token === token ? { ...current, askError } : current,
    );
  }, []);

  // Was der Inhaber ändert, nimmt den allgemeinen Fehler über „Speichern“ weg und die Konflikthinweise, die nicht mehr
  // stimmen.
  const editForm = (change: (form: OfferForm) => OfferForm) => {
    setSheet((current) => {
      if (current?.kind !== 'form') return current;
      const form = withoutFormError(change(current.form));
      const conflicts =
        current.base === null
          ? current.conflicts
          : liveConflicts(current.conflicts, form, current.base);
      return { ...current, form, conflicts };
    });
  };

  const askRemove = () => {
    setSheet((current) =>
      current?.kind === 'form' ? { ...current, ask: true, askError: null } : current,
    );
    // Die Frage selbst bekommt den Fokus; ihre Folgen liest der Dialog über seine Beschreibung mit.
    requestFocus(KEYS.title);
  };

  // „Zurück“, Schleier und Escape in der Rückfrage: ins Formular, Eingaben bleiben.
  const back = () => {
    const current = sheetRef.current;
    if (current?.kind === 'form' && current.ask) {
      if (!free()) return;
      setSheet({ ...current, ask: false, askError: null });
      requestFocus(KEYS.remove);
      return;
    }
    close();
  };

  return {
    sheet,
    openNew,
    openEdit,
    openUnreadable,
    close,
    back,
    drop,
    openToken,
    update,
    setAskError,
    editForm,
    askRemove,
  };
}
