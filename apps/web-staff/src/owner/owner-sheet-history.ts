import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
  leaveForeignEntry,
  pushSheetEntry,
  stepBackFrom,
  whenSettled,
} from '../new-order/use-sheet-history';
import { isOwnerAreaEntryOf, ownerAreaEntry } from '../view-url';

// Zurück-Taste und offene Blätter im Inhaber-Bereich: Solange ein Blatt offen ist, liegt ein eigener Eintrag über dem
// der Seite. Zurück verlässt dann nur ihn und geht im obersten Blatt einen Schritt zurück (`stepBack`): Rückfrage zu,
// inneres Formular zu, Blatt zu oder nachfragen, ob Getipptes verworfen wird. Ist danach noch ein Blatt offen, kommt der
// Eintrag sofort wieder. Der Rahmen hält den einen Eintrag, nicht jedes Blatt seinen eigenen: So bleibt er beim Wechsel
// von Blatt zu Blatt (Kategorien → Größen) liegen.
//
// Der Eintrag trägt die Marke der Seite mit, damit ein Neuladen im Inhaber-Bereich bleibt.
//
// Chrome überspringt beim Zurück womöglich Einträge, auf denen niemand getippt hat; ein zweites schnelles Zurück kann
// deshalb hinter der Seite landen. Ist dann noch ein Blatt offen, kommt auch der Eintrag der Seite wieder. Liegt davor
// kein Eintrag der App mehr, verlässt es die App; das lässt sich hier nicht verhindern.

type StepBack = () => void;

export interface OwnerSheets {
  // Meldet ein offenes Blatt an; die Rückgabe meldet es ab.
  readonly open: (stepBack: StepBack) => () => void;
}

// Ohne Rahmen (eine Seite einzeln im Test) gibt es keinen Eintrag.
const OwnerSheetsContext = createContext<OwnerSheets | null>(null);
export const OwnerSheetsProvider = OwnerSheetsContext.Provider;

// Ein offenes Blatt: `stepBack` ist, was die Zurück-Taste in ihm tut.
export function useOwnerSheetEntry(open: boolean, stepBack: StepBack): void {
  const sheets = useContext(OwnerSheetsContext);
  const stepBackRef = useRef(stepBack);
  useLayoutEffect(() => {
    stepBackRef.current = stepBack;
  });
  useLayoutEffect(
    () => (open ? sheets?.open(() => stepBackRef.current()) : undefined),
    [open, sheets],
  );
}

export interface OwnerSheetHistory {
  readonly sheets: OwnerSheets;
  // Ein Zurück des Nutzers. `true`: Es galt einem offenen Blatt und ist damit erledigt.
  readonly stepBack: () => boolean;
  // Neue Adresse einer Seite: Sie ersetzt den Eintrag eines offenen Blatts, statt ihn verwaist stehen zu lassen.
  readonly showPage: (path: string) => void;
}

// `currentPath`: Adresse der gezeigten Seite.
export function useOwnerSheetHistory(
  signedInAt: string,
  currentPath: () => string,
): OwnerSheetHistory {
  const stackRef = useRef<StepBack[]>([]);
  // Kennung des eigenen Eintrags, solange er besteht.
  const keyRef = useRef<string | null>(null);
  // Zahl der offenen Blätter; ein Wechsel im selben Zug ändert sie nicht, der Eintrag bleibt.
  const [count, setCount] = useState(0);
  const currentPathRef = useRef(currentPath);
  useLayoutEffect(() => {
    currentPathRef.current = currentPath;
  });

  const sheets = useMemo<OwnerSheets>(
    () => ({
      open: (stepBack) => {
        stackRef.current.push(stepBack);
        setCount(stackRef.current.length);
        return () => {
          stackRef.current = stackRef.current.filter((entry) => entry !== stepBack);
          setCount(stackRef.current.length);
        };
      },
    }),
    [],
  );

  // Nach einem Neuladen steht der Eintrag eines Blatts oben, das es nicht mehr gibt.
  useEffect(() => {
    if (isOwnerAreaEntryOf(window.history.state, signedInAt)) leaveForeignEntry();
  }, [signedInAt]);

  const open = count > 0;
  useEffect(() => {
    if (!open) return undefined;
    const cancel = whenSettled(() => {
      keyRef.current = pushSheetEntry(ownerAreaEntry(signedInAt));
    });
    return () => {
      cancel?.();
      const key = keyRef.current;
      keyRef.current = null;
      if (key !== null) stepBackFrom(key);
    };
  }, [open, signedInAt]);

  const stepBack = useCallback(() => {
    const top = stackRef.current.at(-1);
    if (top === undefined) return false;
    keyRef.current = null;
    const page = ownerAreaEntry(signedInAt);
    const path = currentPathRef.current();
    const onPage =
      window.location.pathname === path && isOwnerAreaEntryOf(window.history.state, signedInAt);
    if (!onPage) window.history.pushState(page, '', path);
    // Sofort gezeichnet: Erst danach steht fest, ob noch ein Blatt offen ist.
    flushSync(top);
    if (stackRef.current.length > 0) keyRef.current = pushSheetEntry(page);
    return true;
  }, [signedInAt]);

  const showPage = useCallback(
    (path: string) => {
      const page = ownerAreaEntry(signedInAt);
      if (keyRef.current !== null) {
        keyRef.current = null;
        window.history.replaceState(page, '', path);
        return;
      }
      whenSettled(() => window.history.pushState(page, '', path));
    },
    [signedInAt],
  );

  return useMemo(() => ({ sheets, stepBack, showPage }), [sheets, stepBack, showPage]);
}
