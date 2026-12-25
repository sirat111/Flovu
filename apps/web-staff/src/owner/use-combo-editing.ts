import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerCombo } from '@fluvo/schemas';
import { useWorkHold } from '../pwa/work-holds';
import { COMBO_KEYS, comboEditKey, isBare, partHeadKey } from './combo-check';
import {
  comboFormOf,
  emptyCombo,
  isComboDirty,
  isComboStarted,
  openPart,
  partHasErrors,
  type ComboForm,
} from './combo-form';
import { comboRemover, comboSaver, type ComboActionContext } from './combo-saver';
import {
  COMBO_GONE,
  comboDishFinder,
  partFocus,
  type ComboEditingInputs,
  type ComboSheet,
} from './combo-sheet-state';
import { dishLabel } from './offer-menu';
import { KEYS, MENU_MISSING_WHY, UNCHANGED_WHY } from './offer-sheet-text';
import { useOfferSend } from './use-offer-send';
import { BUSY_WHY } from './use-offer-toggle';

// Das Blatt „Kombi“: welches offen ist, Eingaben, Fokus beim Öffnen und Schließen, die Rückfrage beim Entfernen und
// die Sperre, solange gesendet wird. Speichern und Entfernen stehen in combo-saver.ts; nach dem Verlassen der Seite
// wird nichts mehr gesetzt. Jedes Blatt trägt eine eigene Nummer, damit eine späte Antwort nie in einem anderen landet.

// Eins zur Zeit, auch gegenüber dem Schalten; `lockedWhy` gilt sofort, noch im selben Tipp.
function useExclusive(inputsRef: { readonly current: ComboEditingInputs }) {
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const lockedWhy = useCallback(
    () => (sendingRef.current || inputsRef.current.isToggling() ? BUSY_WHY : null),
    [inputsRef],
  );
  const exclusive = async (run: () => Promise<void>) => {
    if (sendingRef.current || inputsRef.current.isToggling()) {
      inputsRef.current.announce(BUSY_WHY);
      return;
    }
    sendingRef.current = true;
    setBusy(true);
    try {
      await run();
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };
  return { busy, sendingRef, mountedRef, lockedWhy, exclusive };
}

const sheetOf = (token: number, base: OwnerCombo | null, trigger: string): ComboSheet => ({
  token,
  trigger,
  base,
  form: base === null ? emptyCombo() : comboFormOf(base),
  ask: false,
  askError: null,
  unclear: false,
  realign: false,
  warnedInput: null,
});

// Warum „Speichern“ bzw. „Anlegen“ gerade nicht geht; `null`: frei.
function saveWhyOf(
  sheet: ComboSheet | null,
  hasMenu: boolean,
  bare: (form: ComboForm) => (index: number) => boolean,
): string | null {
  if (sheet === null) return null;
  if (sheet.base === null) return hasMenu ? null : MENU_MISSING_WHY;
  return isComboDirty(sheet.form, sheet.base, bare(sheet.form)) ? null : UNCHANGED_WHY;
}

// Im Blatt steht etwas, das noch nicht gespeichert ist.
function isChanged(
  sheet: ComboSheet | null,
  bare: (form: ComboForm) => (index: number) => boolean,
): boolean {
  if (sheet === null) return false;
  if (sheet.base === null) return isComboStarted(sheet.form);
  return isComboDirty(sheet.form, sheet.base, bare(sheet.form));
}

// Das offene Blatt; `show` gilt sofort, noch bevor es gezeichnet ist.
function useSheetSlot() {
  const [sheet, setSheet] = useState<ComboSheet | null>(null);
  const sheetRef = useRef(sheet);
  useEffect(() => {
    sheetRef.current = sheet;
  });
  const show = (next: ComboSheet | null) => {
    sheetRef.current = next;
    setSheet(next);
  };
  return { sheet, sheetRef, show };
}

export function useComboEditing(inputs: ComboEditingInputs) {
  const { api, announce, requestFocus } = inputs;
  const { sheet, sheetRef, show } = useSheetSlot();
  const tokenRef = useRef(0);
  const inputsRef = useRef(inputs);
  const { busy, sendingRef, mountedRef, lockedWhy, exclusive } = useExclusive(inputsRef);
  // Ein unklares Anlegen überlebt das Schließen des Blatts.
  const unclearCreateRef = useRef<string | null>(null);
  useEffect(() => {
    inputsRef.current = inputs;
  });
  // Ein offenes Blatt trägt Eingaben, die ein Neuladen der App verlöre.
  useWorkHold(sheet !== null || busy);
  const send = useOfferSend(inputs.wait);

  const bareOf = (form: ComboForm) => (index: number) => {
    const part = form.parts[index];
    return part !== undefined && isBare(part, inputsRef.current.toppings.stateOf(part.pick));
  };

  // `true`: frei; sonst ist der Grund angesagt.
  const free = () => {
    const why = lockedWhy();
    if (why !== null) announce(why);
    return why === null;
  };

  const open = (base: OwnerCombo | null, trigger: string, focus: string) => {
    if (!free()) return;
    send.release('update');
    inputs.onOpen();
    tokenRef.current += 1;
    const next = sheetOf(tokenRef.current, base, trigger);
    if (base !== null)
      inputs.toppings.seed(
        base,
        next.form.parts.map((part) => part.pick),
      );
    show(next);
    requestFocus(focus);
    void inputs.loadMenu();
  };

  // Ohne Sperre und ohne Fokus: für Antworten, die das Blatt selbst schließen. Mit `token` nur dieses Blatt.
  const drop = (token?: number) => {
    const current = sheetRef.current;
    if (current === null || (token !== undefined && current.token !== token)) return;
    send.release('update');
    show(null);
    inputsRef.current.onClosed();
  };

  const close = () => {
    const current = sheetRef.current;
    if (current === null || !free()) return;
    drop();
    requestFocus(current.trigger);
  };

  // „Zurück“, Schleier und Escape in der Rückfrage: ins Formular, Eingaben bleiben.
  const back = () => {
    const current = sheetRef.current;
    if (current?.ask !== true) {
      close();
      return;
    }
    if (!free()) return;
    show({ ...current, ask: false, askError: null });
    requestFocus(COMBO_KEYS.removeAsk);
  };

  // Ändert das Formular; `false`: gerade gesperrt (der Grund ist angesagt).
  const edit = (change: (form: ComboForm) => ComboForm): boolean => {
    if (sendingRef.current) {
      announce(BUSY_WHY);
      return false;
    }
    const current = sheetRef.current;
    if (current === null) return false;
    show({ ...current, form: change(current.form) });
    return true;
  };

  const askRemove = () => {
    const current = sheetRef.current;
    if (current === null) return;
    show({ ...current, ask: true, askError: null });
    // Die Frage selbst bekommt den Fokus; ihre Folgen liest der Dialog über seine Beschreibung mit.
    requestFocus(KEYS.title);
  };

  const gone = async (token: number, reload = true) => {
    drop(token);
    inputsRef.current.setPageNote(COMBO_GONE);
    announce(COMBO_GONE);
    if (reload) await inputsRef.current.reload();
    if (mountedRef.current) requestFocus(COMBO_KEYS.list);
  };

  // Ändert nur die Ansicht (Auf- und Zuklappen): geht auch, solange gesendet wird.
  const view = (change: (form: ComboForm) => ComboForm) => {
    const current = sheetRef.current;
    if (current !== null) show({ ...current, form: change(current.form) });
  };

  // Erst beim Tipp gebaut: mit dem Stand dieses Zeichnens, ohne beim Zeichnen etwas zu lesen.
  const context = (): ComboActionContext => ({
    api,
    inputs: () => inputsRef.current,
    current: () => sheetRef.current,
    show,
    update: (token, change) => {
      const current = sheetRef.current;
      if (current !== null && current.token === token) show(change(current));
    },
    drop,
    gone,
    send,
    unclearCreate: {
      get: () => unclearCreateRef.current,
      set: (input) => {
        unclearCreateRef.current = input;
      },
    },
    exclusive,
    mounted: () => mountedRef.current,
    bareOf,
    labelOf: (itemId) =>
      dishLabel(comboDishFinder(inputsRef.current.menu, sheetRef.current?.base ?? null)(itemId)),
  });

  const saveWhy = (blocked: string | null): string | null =>
    blocked ?? (busy ? BUSY_WHY : saveWhyOf(sheet, inputs.menu !== null, bareOf));

  // „Zur Stelle“: den ersten Bestandteil mit Fehler aufklappen und dorthin.
  const goToError = () => {
    const current = sheetRef.current;
    const index = current?.form.parts.findIndex(partHasErrors) ?? -1;
    const part = current?.form.parts[index];
    if (current === null || part === undefined) return;
    show({ ...current, form: openPart(current.form, index) });
    const { menu, toppings } = inputsRef.current;
    requestFocus([
      ...partFocus(part, index, menu, toppings.stateOf(part.pick)),
      partHeadKey(index),
    ]);
  };

  return {
    sheet,
    busy,
    openNew: () => open(null, COMBO_KEYS.newCombo, KEYS.name),
    openEdit: (combo: OwnerCombo) => open(combo, comboEditKey(combo.id), KEYS.close),
    close,
    back,
    drop,
    edit,
    view,
    askRemove,
    save: (why: string | null) => comboSaver(context())(why),
    saveWhy,
    isChanged: () => isChanged(sheet, bareOf),
    remove: (why: string | null) => comboRemover(context())(why),
    goToError,
    lockedWhy,
  };
}

export type ComboEditing = ReturnType<typeof useComboEditing>;
