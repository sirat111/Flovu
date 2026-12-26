import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { OperatorSessionInfo } from '@fluvo/schemas';
import { Toast } from '../orders/Toast';
import { useLayers, type Layers } from '../use-layers';
import { endsSoonSaid } from './AccessBanner';
import { useAccessEndPlace } from './use-access-end-place';

// Höchstens fünf Minuten vor dem spätesten Ende des Betreiber-Zugriffs (ADR 0075) sagt es die App je Zugriff einmal,
// dringend, denn danach ist Getipptes weg. Liegt ein modaler Dialog offen, sagt und zeigt es der oberste
// (`SheetAccessEnd`): Der Balken ist dahinter `inert`, und was neben einem modalen Dialog steht, hört ein Vorleser
// womöglich nicht. Sonst kommt eine Meldung. Zu sehen bleibt es, bis der Zugriff endet: im Balken und in jedem Dialog.

const PAGE = 'page';

// Zwei Sätze neben einer laufenden Eingabe brauchen länger als eine kurze Bestätigung.
const SHOWN_MS = 15_000;

interface AccessEndChannel extends Layers {
  readonly text: string | null;
  // Wer es ansagt: eine Ebene oder die Seite.
  readonly by: string | null;
}

const AccessEndContext = createContext<AccessEndChannel | null>(null);

// Für eine modale Ebene: was sie zeigt und was sie ansagt. Außerhalb des Zugriffs `null`.
export function useAccessEndIn(
  layer: string,
): { readonly shown: string | null; readonly said: string | null } | null {
  const channel = useContext(AccessEndContext);
  const claim = channel?.claim;
  useLayoutEffect(() => claim?.(layer), [claim, layer]);
  if (channel === null) return null;
  return {
    shown: channel.top === layer ? channel.text : null,
    said: channel.by === layer ? channel.text : null,
  };
}

interface Told {
  readonly access: string;
  readonly by: string | null;
  // Die Ansage ist vorbei: Bliebe sie stehen, läse mancher Vorleser sie erneut, wenn ihr Blatt wieder nach oben kommt.
  readonly done: boolean;
}

export function AccessEndScope({
  session,
  endsSoon,
  children,
}: {
  readonly session: OperatorSessionInfo;
  readonly endsSoon: boolean;
  readonly children: ReactNode;
}) {
  const { top, claim } = useLayers();
  const access = `${session.tenant_id}:${session.access_started_at}`;
  const [region, setRegion] = useState<HTMLElement | null>(null);
  const [told, setTold] = useState<Told>({ access, by: null, done: false });
  if (told.access !== access) setTold({ access, by: null, done: false });
  // Erst wenn die Region der Seite steht: Dann hat sich auch ein Blatt angemeldet, das von Anfang an offen ist.
  else if (endsSoon && region !== null && told.by === null) setTold({ ...told, by: top ?? PAGE });
  // Geht darüber eine Ebene auf, zeigt die es weiter.
  else if (told.by === PAGE && !told.done && top !== null) setTold({ ...told, done: true });
  const inSheet = told.by !== null && told.by !== PAGE && !told.done;
  useEffect(() => {
    if (!inSheet) return undefined;
    const timer = setTimeout(() => setTold((now) => ({ ...now, done: true })), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [inSheet]);
  const by = told.done ? null : told.by;
  const text = endsSoon ? endsSoonSaid(session) : null;
  const onPage = text !== null && by === PAGE;
  useAccessEndPlace(region, onPage);
  const channel = useMemo(() => ({ top, claim, text, by }), [top, claim, text, by]);
  return (
    <AccessEndContext value={channel}>
      {children}
      {/* Steht von Anfang an leer da, damit ein Vorleser die Meldung hört. */}
      <div ref={setRegion} role="alert" className="access-end">
        {onPage ? (
          <Toast
            text={text}
            ms={SHOWN_MS}
            onDone={() => setTold((now) => ({ ...now, done: true }))}
          />
        ) : null}
      </div>
    </AccessEndContext>
  );
}
