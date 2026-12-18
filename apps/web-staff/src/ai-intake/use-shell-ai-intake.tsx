import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import type { SessionResponse } from '@fluvo/schemas';
import type { AiIntakeApi } from '../api/ai-intake';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { AiIntakeBar, AiIntakeChip } from './AiIntakeBar';
import { useAiIntake } from './use-ai-intake';

// Schalter der KI-Annahme in der Hülle der Annahme: der Status für den Kopf und die aufklappbare Wahl darunter. Der
// Stand wird mit jeder aufgefrischten Sitzung neu gelesen (Takt, Rückkehr ans Tablet): Am ruhenden Tablet wechselt er
// sonst unbemerkt, wenn das Restaurant öffnet oder schließt. „Heute“ für die Wiederöffnung ist der Tag laut Server zur
// Zeit des gelesenen Stands, nicht der Sitzung.
// Mit dem Wechsel der Ansicht und beim Zuklappen geht die Wahl samt Meldung zu. Ohne Zugang gibt es beides nicht.

export function useShellAiIntake({
  api,
  session,
  connection,
  view,
  covered,
  onSessionExpired,
}: {
  readonly api: AiIntakeApi | undefined;
  // Auch die Sitzung des Betreiber-Zugriffs: gebraucht werden nur Zeitzone und Serverzeit.
  readonly session: Pick<SessionResponse, 'timezone' | 'server_time'>;
  readonly view: string;
  readonly connection: ConnectionStatus;
  // Ein Blatt ist offen: die Wahl wird inert wie Kopf und Hinweise.
  readonly covered: boolean;
  readonly onSessionExpired: () => void;
}): { readonly chip: ReactNode; readonly bar: ReactNode } {
  const intake = useAiIntake({
    api,
    connection,
    timezone: session.timezone,
    refreshKey: session.server_time,
    onSessionExpired,
  });
  const [open, setOpen] = useState(false);
  const [openedIn, setOpenedIn] = useState(view);
  const { dismiss } = intake;
  if (openedIn !== view) {
    setOpenedIn(view);
    setOpen(false);
    dismiss();
  }
  const chipRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const close = useCallback(() => {
    setOpen(false);
    dismiss();
    chipRef.current?.focus();
  }, [dismiss]);
  const toggle = () => {
    if (open) dismiss();
    setOpen(!open);
  };
  if (api === undefined) return { chip: null, bar: null };
  return {
    chip: (
      <AiIntakeChip
        intake={intake}
        timezone={session.timezone}
        open={open}
        panelId={panelId}
        chipRef={chipRef}
        onToggle={toggle}
      />
    ),
    bar: open ? (
      <AiIntakeBar
        intake={intake}
        timezone={session.timezone}
        panelId={panelId}
        inert={covered}
        onClose={close}
      />
    ) : null,
  };
}
