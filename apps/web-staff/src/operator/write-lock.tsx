import { createContext, useContext, useId, type ReactNode } from 'react';
import { InfoIcon } from '../icons';

// Sperre aller ändernden Handlungen im Betreiber-Zugriff (ADR 0075): Der Server weist sie ohnehin ab (403); die
// Oberfläche zeigt das vorher. Ein gesperrter Knopf bleibt sichtbar und fokussierbar (`aria-disabled`, nie
// `disabled`) und schickt beim Tipp nichts. Wer einen Knopf sperrt, fragt `useWriteLock()`: `null` heißt, Ändern
// geht; sonst steht der Grund da. Außerhalb des Zugriffs gibt es keinen Anbieter, dann ist nichts gesperrt.
//
// Der Grund steht genau einmal sichtbar da: im Balken des Zugriffs (`AccessBanner`, unter `ACCESS_REASON_ID`), der
// über jeder Ansicht steht. Er ist ein gewollter Zustand, kein Fehler — deshalb keine rote Zeile (`.blocked`) und kein
// Hinweis je Seite; jeder gesperrte Knopf und jedes Feld, das nichts annimmt, verweist auf den Balken. Ein offenes
// Blatt trägt den Grund einmal selbst im Kopf (`SheetReasonScope`, `SheetAccessReason`): Hinter ihm ist der Balken
// `inert`, und wo das Blatt die volle Breite hat, deckt es ihn ab; nur dort steht der Text im Blatt sichtbar, sonst
// nur für Vorleser (styles.css). Gesperrtes im Blatt verweist auf diesen Text.
// Andere Sperrgründe (kein Netz, ein laufender Befehl) sind Störungen und stehen weiter als `.blocked` am Ort.

export const WRITE_LOCK_REASON = 'Im Betreiber-Zugriff nur ansehen.';

// Die eine Stelle mit dem Grund im Balken; sie steht einmal im Dokument.
export const ACCESS_REASON_ID = 'access-write-lock-reason';

const WriteLockContext = createContext<string | null>(null);

export function WriteLockProvider({
  locked,
  children,
}: {
  readonly locked: boolean;
  readonly children: ReactNode;
}) {
  return (
    <WriteLockContext.Provider value={locked ? WRITE_LOCK_REASON : null}>
      {children}
    </WriteLockContext.Provider>
  );
}

export function useWriteLock(): string | null {
  return useContext(WriteLockContext);
}

// Im Betreiber-Zugriff fragt nichts im Takt: Jede Anfrage verlängert am Server den Leerlauf des Zugriffs, der sonst nie
// abliefe. Gefragt wird nur auf eine Handlung des Menschen (Seite öffnen, Neu laden, Rückkehr in den Tab).
export function useTimedRequests(): boolean {
  return useContext(WriteLockContext) === null;
}

// Ob ein Eingabefeld nichts annimmt (`readOnly`): während der Sperre, sonst solange `busy` (etwa beim Senden). Es zeigt
// dann weiter, was darin steht.
export function useReadOnlyField(busy: boolean): boolean {
  return useWriteLock() !== null || busy;
}

// Eigenschaften eines gesperrten Knopfs; `reasonId` zeigt auf den Text des Grunds. Ohne Sperre keine.
export function writeLockedProps(
  reason: string | null,
  reasonId: string,
): { readonly 'aria-disabled'?: true; readonly 'aria-describedby'?: string } {
  return reason === null ? {} : { 'aria-disabled': true, 'aria-describedby': reasonId };
}

// Sichtbarer Sperrgrund (`.blocked`) am Ort, etwa ohne Netz; die Sperre des Zugriffs steht schon im Balken bzw. im
// Kopf des Blatts und hier nicht noch einmal.
export function BlockedLine({ why, id }: { readonly why: string | null; readonly id?: string }) {
  const lock = useWriteLock();
  return why === null || why === lock ? null : (
    <p className="blocked" id={id}>
      {why}
    </p>
  );
}

// ID des Grunds im Kopf des offenen Blatts; außerhalb eines Blatts und außerhalb des Zugriffs keine.
const SheetReasonContext = createContext<string | null>(null);

// Umfasst ein Blatt; darin verweist Gesperrtes auf den Grund im Kopf (`SheetAccessReason`). Liegt der Umfang schon in
// einem äußeren desselben Blatts (etwa um eine Komponente, die oberhalb des Dialogs Verweise ausrechnet), gilt dessen
// ID weiter.
export function SheetReasonScope({ children }: { readonly children: ReactNode }) {
  const own = useId();
  const outer = useContext(SheetReasonContext);
  const lock = useWriteLock();
  return (
    <SheetReasonContext.Provider value={lock === null ? null : (outer ?? own)}>
      {children}
    </SheetReasonContext.Provider>
  );
}

// Der Grund im Kopf eines Blatts, einmal je Blatt, direkt unter dessen Kopfzeile.
export function SheetAccessReason() {
  const id = useContext(SheetReasonContext);
  const lock = useWriteLock();
  return id === null || lock === null ? null : (
    <div className="note note--info sheet__access" id={id}>
      <InfoIcon />
      <span>{lock}</span>
    </div>
  );
}

// Für Knöpfe mit eigenem Sperrgrund (`why`): Ist es die Sperre des Zugriffs, die ID des Grunds — im Blatt dessen
// eigener, sonst der im Balken.
export function useWriteLockReasonId(why: string | null): string | undefined {
  const lock = useWriteLock();
  const inSheet = useContext(SheetReasonContext);
  return lock !== null && why === lock ? (inSheet ?? ACCESS_REASON_ID) : undefined;
}

// Worauf ein Knopf mit eigenem Sperrgrund verweist: im Zugriff auf den Grund (Balken oder Kopf des Blatts), sonst auf
// seine eigene `BlockedLine` (`ownId`); ohne Grund auf nichts.
export function useBlockedReasonId(why: string | null, ownId: string): string | undefined {
  return useWriteLockReasonId(why) ?? (why === null ? undefined : ownId);
}

// Mehrere IDs für `aria-describedby`; ohne eine bleibt das Attribut weg.
export function describedByOf(...ids: readonly (string | null | undefined)[]): string | undefined {
  const joined = ids.filter((id) => id !== null && id !== undefined && id !== '').join(' ');
  return joined === '' ? undefined : joined;
}
