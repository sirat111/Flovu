import { createContext, useContext, useId, type ReactNode } from 'react';
import type { OperatorPermission } from '@fluvo/schemas';
import { InfoIcon } from '../icons';

// Sperre ändernder Handlungen im Betreiber-Zugriff (ADR 0075): Offen ist, was der Server mit der Sitzung als Befugnis
// nennt (`permissions`); alles andere weist er ab (403), und die Oberfläche zeigt das vorher. Ein gesperrter Knopf bleibt
// sichtbar und fokussierbar (`aria-disabled`, nie `disabled`) und schickt beim Tipp nichts. Wer einen Knopf sperrt, fragt
// `useWriteLock(befugnis)`: `null` heißt, Ändern geht; sonst steht der Grund da. Eine Stelle ohne genannte Befugnis ist im
// Zugriff immer gesperrt. Außerhalb des Zugriffs gibt es keinen Anbieter, dann ist nichts gesperrt.
//
// Der Grund steht sichtbar bei dem, was gesperrt ist, in der Farbe eines Hinweises — er ist ein gewollter Zustand, kein
// Fehler. Im Inhaber-Bereich ist viel gesperrt: dort steht er einmal unter dem Seitentitel (`PageAccessReason`), in einem
// Blatt einmal in dessen Kopf (`SheetReasonScope`, `SheetAccessReason`), denn hinter dem Blatt ist die Seite `inert`; wo
// das Blatt die Seite nicht verdeckt, ist er im Kopf nur für Vorleser (styles.css). Alles Gesperrte verweist darauf. Ist die
// Seite mit ihrer Befugnis offen (`PageAccessScope`), fehlt er an beiden Stellen; ein Abschnitt, der darin gesperrt bleibt,
// trägt ihn unter seiner Überschrift (`SectionReasonScope`). In der Annahme ist nur Einzelnes gesperrt: dort steht er
// direkt am Ort (`BlockedLine`).
// Andere Sperrgründe (kein Netz, ein laufender Befehl) sind Störungen und stehen immer als rote `.blocked` am Ort.

export const WRITE_LOCK_REASON = 'Im Betreiber-Zugriff gesperrt.';

// Der Grund unter dem Seitentitel; er steht einmal im Dokument.
export const ACCESS_REASON_ID = 'access-write-lock-reason';

// Befugnisse des Zugriffs; `null` außerhalb.
const AccessContext = createContext<readonly OperatorPermission[] | null>(null);

// ID der gemeinsamen Stelle mit dem Grund (Seitentitel oder Kopf des Blatts); `null`, wo er am Ort steht.
const SharedReasonContext = createContext<string | null>(null);

const NO_PERMISSIONS: readonly OperatorPermission[] = [];

export function WriteLockProvider({
  locked,
  permissions = NO_PERMISSIONS,
  reasonOnPage = false,
  children,
}: {
  readonly locked: boolean;
  // Fehlt die Angabe des Servers, ist alles gesperrt.
  readonly permissions?: readonly OperatorPermission[] | undefined;
  // Die Seiten tragen den Grund unter dem Titel (`PageAccessReason`).
  readonly reasonOnPage?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <AccessContext.Provider value={locked ? permissions : null}>
      <SharedReasonContext.Provider value={locked && reasonOnPage ? ACCESS_REASON_ID : null}>
        {children}
      </SharedReasonContext.Provider>
    </AccessContext.Provider>
  );
}

export function useInOperatorAccess(): boolean {
  return useContext(AccessContext) !== null;
}

export function useWriteLock(permission?: OperatorPermission): string | null {
  const granted = useContext(AccessContext);
  if (granted === null) return null;
  return permission !== undefined && granted.includes(permission) ? null : WRITE_LOCK_REASON;
}

// Im Betreiber-Zugriff fragt nichts im Takt, auch nicht mit Befugnis: Jede Anfrage verlängert am Server den Leerlauf des
// Zugriffs, der sonst nie abliefe. Gefragt wird nur auf eine Handlung des Menschen (Seite öffnen, Neu laden, Rückkehr in
// den Tab).
export function useTimedRequests(): boolean {
  return !useInOperatorAccess();
}

// Ob ein Eingabefeld nichts annimmt (`readOnly`): während der Sperre, sonst solange `busy` (etwa beim Senden). Es zeigt
// dann weiter, was darin steht. Wie `useWriteLock`: Ohne genannte Befugnis nimmt es im Zugriff nie etwas an.
export function useReadOnlyField(busy: boolean, permission?: OperatorPermission): boolean {
  return useWriteLock(permission) !== null || busy;
}

// Eigenschaften eines gesperrten Knopfs; `reasonId` zeigt auf den Text des Grunds. Ohne Sperre keine.
export function writeLockedProps(
  reason: string | null,
  reasonId: string,
): { readonly 'aria-disabled'?: true; readonly 'aria-describedby'?: string } {
  return reason === null ? {} : { 'aria-disabled': true, 'aria-describedby': reasonId };
}

// Ob `why` die Sperre des Zugriffs ist und nicht ein anderer Grund.
function useIsAccessLock(why: string | null): boolean {
  return useInOperatorAccess() && why === WRITE_LOCK_REASON;
}

// Sichtbarer Sperrgrund am Ort: eine Störung rot, die Sperre des Zugriffs in der Farbe eines Hinweises. Steht sie schon
// an der gemeinsamen Stelle (Seitentitel, Kopf des Blatts), wiederholt der Ort sie nicht.
export function BlockedLine({ why, id }: { readonly why: string | null; readonly id?: string }) {
  const lock = useIsAccessLock(why);
  const shared = useContext(SharedReasonContext);
  if (why === null || (lock && shared !== null)) return null;
  return (
    <p className={lock ? 'blocked blocked--info' : 'blocked'} id={id}>
      {why}
    </p>
  );
}

// Eine einzelne gesperrte Handlung neben offenen: Der Grund steht als Paar eng über ihr (`.access-lock`), damit er sich
// keinem anderen Knopf zuordnen lässt. Steht der Grund schon an der gemeinsamen Stelle oder sperrt etwas anderes, bleibt
// die Handlung, wie sie ist.
export function LockedHere({
  why,
  id,
  children,
}: {
  readonly why: string | null;
  readonly id: string;
  readonly children: ReactNode;
}) {
  const lock = useIsAccessLock(why);
  const shared = useContext(SharedReasonContext);
  return lock && shared === null ? (
    <div className="access-lock">
      <BlockedLine why={why} id={id} />
      {children}
    </div>
  ) : (
    children
  );
}

// Trägt eine sonst freie Seite des Inhaber-Bereichs nur eine einzelne gesperrte Handlung, steht der Grund auch dort am
// Ort statt unter dem Titel.
export function ReasonAtPlace({ children }: { readonly children: ReactNode }) {
  return <SharedReasonContext.Provider value={null}>{children}</SharedReasonContext.Provider>;
}

const SectionReasonContext = createContext<string | null>(null);

// Umfasst einen Abschnitt, in dem der Betreiber nie etwas ändern darf, auf einer sonst offenen Seite: Der Grund steht
// einmal unter seiner Überschrift (`SectionAccessReason`), alles Gesperrte darin verweist darauf. Steht er schon unter dem
// Seitentitel, wiederholt der Abschnitt ihn nicht.
export function SectionReasonScope({ children }: { readonly children: ReactNode }) {
  const own = useId();
  const shared = useContext(SharedReasonContext);
  const inAccess = useInOperatorAccess();
  const section = inAccess && shared === null ? own : null;
  return (
    <SectionReasonContext.Provider value={section}>
      <SharedReasonContext.Provider value={section ?? shared}>
        {children}
      </SharedReasonContext.Provider>
    </SectionReasonContext.Provider>
  );
}

// Der Grund unter der Überschrift des Abschnitts.
export function SectionAccessReason() {
  const id = useContext(SectionReasonContext);
  return id === null ? null : (
    <p className="blocked blocked--info" id={id}>
      {WRITE_LOCK_REASON}
    </p>
  );
}

// Ob der Grund an einer gemeinsamen Stelle steht, die beim Tipp auf Gesperrtes nicht im Bild sein muss.
export function useReasonIsShared(): boolean {
  return useContext(SharedReasonContext) !== null;
}

// Umfasst eine Seite des Inhaber-Bereichs, deren Handlungen an einer Befugnis hängen. Mit ihr ist die Seite offen: kein
// Grund unter dem Titel, keiner im Kopf ihrer Blätter; was darin trotzdem gesperrt ist, nennt seinen Grund am Ort
// (`LockedHere`). Ohne sie bleibt die Seite ganz gesperrt. Er liegt außen um die Komponente,
// die Verweise ausrechnet.
export function PageAccessScope({
  permission,
  children,
}: {
  readonly permission: OperatorPermission;
  readonly children: ReactNode;
}) {
  const locked = useWriteLock(permission) !== null;
  const shared = useContext(SharedReasonContext);
  return (
    <SharedReasonContext.Provider value={locked ? shared : null}>
      {children}
    </SharedReasonContext.Provider>
  );
}

// Der Grund im Kopf der Seite, direkt unter dem Titel; nur, wo die Seiten ihn dort tragen. Eine Seite, auf der der
// Betreiber nie etwas ändern darf, sagt in `detail`, was er dort kann.
export function PageAccessReason({ detail }: { readonly detail?: string }) {
  return useContext(SharedReasonContext) === ACCESS_REASON_ID ? (
    <div className="note note--info page__access" id={ACCESS_REASON_ID}>
      <InfoIcon />
      <div>
        <b>{WRITE_LOCK_REASON}</b>
        {detail === undefined ? null : <span>{detail}</span>}
      </div>
    </div>
  ) : null;
}

const InSheetScopeContext = createContext(false);

// Umfasst ein Blatt des Inhaber-Bereichs; darin verweist Gesperrtes auf den Grund im Kopf (`SheetAccessReason`). Auf einer
// offenen Seite (`PageAccessScope`) trägt auch das Blatt keinen gemeinsamen Grund. Liegt
// der Umfang schon in einem äußeren desselben Blatts (etwa um eine Komponente, die oberhalb des Dialogs Verweise
// ausrechnet), gilt dessen ID weiter.
export function SheetReasonScope({ children }: { readonly children: ReactNode }) {
  const own = useId();
  const shared = useContext(SharedReasonContext);
  const inSheet = useContext(InSheetScopeContext);
  if (inSheet) return children;
  return (
    <InSheetScopeContext.Provider value>
      <SharedReasonContext.Provider value={shared === null ? null : own}>
        {children}
      </SharedReasonContext.Provider>
    </InSheetScopeContext.Provider>
  );
}

// Der Grund im Kopf eines Blatts, einmal je Blatt, direkt unter dessen Kopfzeile.
export function SheetAccessReason() {
  const id = useContext(SharedReasonContext);
  const inSheet = useContext(InSheetScopeContext);
  return id === null || !inSheet ? null : (
    <div className="note note--info sheet__access" id={id}>
      <InfoIcon />
      <span>{WRITE_LOCK_REASON}</span>
    </div>
  );
}

// ID der gemeinsamen Stelle, wenn `why` die Sperre des Zugriffs ist und sie dort steht; sonst nichts.
export function useWriteLockReasonId(why: string | null): string | undefined {
  const shared = useContext(SharedReasonContext);
  return useIsAccessLock(why) && shared !== null ? shared : undefined;
}

// Worauf ein Knopf mit eigenem Sperrgrund verweist: auf die gemeinsame Stelle mit der Sperre des Zugriffs, sonst auf
// seine eigene `BlockedLine` (`ownId`); ohne Grund auf nichts.
export function useBlockedReasonId(why: string | null, ownId: string): string | undefined {
  return useWriteLockReasonId(why) ?? (why === null ? undefined : ownId);
}

// Mehrere IDs für `aria-describedby`; ohne eine bleibt das Attribut weg.
export function describedByOf(...ids: readonly (string | null | undefined)[]): string | undefined {
  const joined = ids.filter((id) => id !== null && id !== undefined && id !== '').join(' ');
  return joined === '' ? undefined : joined;
}
