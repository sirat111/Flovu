import { useEffect } from 'react';
import type { OperatorSessionInfo } from '@fluvo/schemas';
import type { AccessArea } from '../app-state';
import { OwnerArea, type OwnerAreaProps } from '../owner/OwnerArea';
import { Shell, type ShellProps } from '../Shell';
import { AccessBanner, type AccessEnding } from './AccessBanner';
import { WriteLockProvider } from './write-lock';

// Betreiber im Betrieb (ADR 0075): dieselbe Annahme und derselbe Inhaber-Bereich wie beim Restaurant, darüber der
// Balken. Offen ist, was die Sitzung als Befugnis nennt, der Rest gesperrt (`WriteLockProvider`): im Inhaber-Bereich steht
// der Grund unter dem Seitentitel, in der Annahme am Ort. Ohne Personenwechsel, ohne Auffrischen des Stands für den
// Ausfall und ohne Live-Meldung (ADR 0076: keine Leitung, kein Klingeln); 401 heißt „Zugriff beendet“, nie Anmeldung.
// Nach einer Störung gibt es nichts nachzutragen: Die Erinnerung „Verbindung wieder da“ entfällt sofort, sonst hielte sie neue
// App-Fassungen auf, bis jemand einen Knopf tippt, den es im Zugriff nicht gibt.

export type AccessShellProps = Omit<
  ShellProps,
  | 'session'
  | 'banner'
  | 'onSwitchPerson'
  | 'onSessionExpired'
  | 'onShowAreaChoice'
  | 'onOpenListLoaded'
  | 'snapshotNotSaved'
  | 'live'
>;

export type AccessOwnerProps = Omit<
  OwnerAreaProps,
  'session' | 'leave' | 'onLeave' | 'onSessionExpired' | 'banner'
>;

export interface OperatorAccessProps {
  readonly session: OperatorSessionInfo;
  readonly area: AccessArea;
  readonly ending: AccessEnding;
  // Nach „Zugriff beenden“ geht es zur Seite des Restaurants im Betreiber-Bereich zurück (geprüfte Adresse liegt vor).
  readonly returnsAfterEnd: boolean;
  readonly onEnd: () => void;
  readonly onToOwner: () => void;
  readonly onToAnnahme: () => void;
  readonly onExpired: () => void;
  readonly shell: AccessShellProps;
  readonly owner: AccessOwnerProps;
}

const NO_PERSON_SWITCH = () => undefined;

export function OperatorAccess({
  session,
  area,
  ending,
  returnsAfterEnd,
  onEnd,
  onToOwner,
  onToAnnahme,
  onExpired,
  shell,
  owner,
}: OperatorAccessProps) {
  const { reconnected, onRecovered } = shell;
  useEffect(() => {
    if (reconnected === true) onRecovered?.();
  }, [reconnected, onRecovered]);
  const banner = (
    <AccessBanner
      session={session}
      ending={ending}
      returnsAfterEnd={returnsAfterEnd}
      onEnd={onEnd}
    />
  );
  return (
    <WriteLockProvider locked permissions={session.permissions} reasonOnPage={area === 'owner'}>
      {area === 'owner' ? (
        <OwnerArea
          {...owner}
          session={session}
          leave="idle"
          onLeave={onToAnnahme}
          onSessionExpired={onExpired}
          banner={banner}
        />
      ) : (
        <Shell
          {...shell}
          session={session}
          banner={banner}
          onSwitchPerson={NO_PERSON_SWITCH}
          onSessionExpired={onExpired}
          onShowAreaChoice={onToOwner}
        />
      )}
    </WriteLockProvider>
  );
}
