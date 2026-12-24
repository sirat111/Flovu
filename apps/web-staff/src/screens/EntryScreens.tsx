import type { Dispatch, RefObject } from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import { ActivationScreen } from '../activation/ActivationScreen';
import type { InvitationsApi } from '../api/invitations';
import type { Action } from '../app-state';
import { AreaChoice, type DeniedNote } from '../area/AreaChoice';
import { SnapshotNotDeletedNote } from '../connectivity/ConnectionNotes';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { readDeviceCode, writeDeviceCode } from '../device-token';
import { pathForView } from '../view-url';
import { connectionBlockedReason } from './signin-text';

// Wege in die App vor der Anmeldung: die Aktivierung per Einladungslink und die Wahl des Bereichs.

// Die Aktivierungsseite mit ihren Ausgängen in die App; die Adresse verliert dabei den Pfad der Aktivierung.
export function ActivationRoute({
  token,
  connection,
  api,
  dropSnapshot,
  dispatch,
}: {
  readonly token: string | null;
  readonly connection: ConnectionStatus;
  readonly api: InvitationsApi;
  // Löscht den Stand für den Internetausfall: das Gerät gehört nach der Aktivierung neu eingerichtet.
  readonly dropSnapshot: () => void;
  readonly dispatch: Dispatch<Action>;
}) {
  return (
    <ActivationScreen
      key={token ?? 'no-link'}
      token={token}
      connection={connection}
      api={api}
      deviceIsSetUp={readDeviceCode() !== null}
      onRedeemed={(deviceToken) => {
        dropSnapshot();
        window.history.replaceState(null, '', pathForView('orders'));
        if (writeDeviceCode(deviceToken)) {
          dispatch({ type: 'to_choice', toast: 'Dein Restaurant ist eingerichtet.' });
        } else dispatch({ type: 'storage_unavailable' });
      }}
      onStorageUnavailable={() => {
        window.history.replaceState(null, '', pathForView('orders'));
        dispatch({ type: 'storage_unavailable' });
      }}
      onShowChoice={() => {
        window.history.replaceState(null, '', pathForView('orders'));
        dispatch({ type: 'to_choice' });
      }}
    />
  );
}

export function ChoiceScreen({
  active,
  denied,
  codeUnchecked,
  connection,
  openInputs,
  snapshotNotDeleted,
  headingRef,
  deniedRef,
  dispatch,
}: {
  readonly active: SessionInfo | null;
  readonly denied: DeniedNote | null;
  readonly codeUnchecked: boolean;
  readonly connection: ConnectionStatus;
  // Zahl der Eingaben, die ein Neuladen verlöre.
  readonly openInputs: number;
  readonly snapshotNotDeleted: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly deniedRef: RefObject<HTMLDivElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  return (
    <div className="app-shell">
      {snapshotNotDeleted ? <SnapshotNotDeletedNote /> : null}
      <AreaChoice
        active={active}
        denied={denied}
        codeUnchecked={codeUnchecked}
        connection={connection}
        openInputs={openInputs}
        headingRef={headingRef}
        deniedRef={deniedRef}
        onAnnahme={() => dispatch({ type: 'choose_annahme' })}
        onOwner={() => dispatch({ type: 'choose_owner' })}
        onBlocked={() =>
          dispatch({ type: 'toast', text: connectionBlockedReason(connection) ?? '' })
        }
      />
    </div>
  );
}
