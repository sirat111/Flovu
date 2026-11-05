import { useEffect, useId, useRef, useState } from 'react';
import type { OrderTimeOptions, RescheduleOrderBody } from '@fluvo/schemas';
import type { OrderAmendApi } from '../api/orders';
import { keepFocusInside } from '../focus-trap';
import { minutesLabel } from '../new-order/delivery-format';
import { BlockedSaidRegion } from './BlockedSaidRegion';
import {
  COMMAND_FAILURE_TEXT,
  type BlockedSaid,
  type CommandFailure,
  type OrderTarget,
  type TimeSaveOutcome,
} from './end-actions';
import { ORDER_TYPE_LABEL, formatClock } from './format';

// Zeit einer offenen Bestellung umstellen (Prototyp annahme-uebersicht, „Zeitwahl“; Muster `NoteSheet`): eine
// sofortige Bestellung wählt aus dem Raster, je Wert steht die Uhrzeit des Servers daneben; eine Vorbestellung
// bekommt eine neue Uhrzeit am selben Tag. Der Schlüssel gilt für genau einen Wert: Eine Wiederholung nach unklarem
// Ausgang schickt ihn noch einmal, ein anderer Wert bekommt einen neuen.

const REJECTED_TEXT: Readonly<
  Record<Extract<TimeSaveOutcome, { kind: 'rejected' }>['error'], string>
> = {
  closed: 'Zu dieser Uhrzeit ist geschlossen. Andere Uhrzeit wählen.',
  time_past: 'Diese Zeit ist schon vorbei. Andere Zeit wählen.',
  invalid: 'So nicht möglich. Andere Zeit wählen.',
};

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'ready'; readonly options: OrderTimeOptions };

export interface TimeSheetProps {
  readonly api: Pick<OrderAmendApi, 'getOrderTime'>;
  readonly target: OrderTarget;
  readonly timezone: string;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  readonly blockedReason: string | null;
  readonly blockedSaid: BlockedSaid | null;
  readonly onBlockedTap: () => void;
  readonly onBack: () => void;
  readonly onSessionExpired: () => void;
  readonly onSave: (body: RescheduleOrderBody) => Promise<TimeSaveOutcome>;
}

export function TimeSheet({
  api,
  target,
  timezone,
  busy,
  failure,
  blockedReason,
  blockedSaid,
  onBlockedTap,
  onBack,
  onSessionExpired,
  onSave,
}: TimeSheetProps) {
  const titleId = useId();
  const clockId = useId();
  const whyId = useId();
  const clockHintId = useId();
  const rejectedId = useId();
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [clock, setClock] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const keyRef = useRef<{ readonly input: string; readonly key: string } | null>(null);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);

  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const result = await api.getOrderTime(target.id);
        if (!current) return;
        if (result.status === 'ok') setLoad({ kind: 'ready', options: result.options });
        else if (result.status === 'session_expired') onExpiredRef.current();
        else if (result.status === 'not_found' || result.status === 'conflict') {
          setLoad({ kind: 'gone' });
        } else setLoad({ kind: 'failed' });
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt das Blatt nicht im Laden hängen.
        if (current) setLoad({ kind: 'failed' });
      }
    })();
    return () => {
      current = false;
    };
  }, [api, target.id, attempt]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onBackRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const keyFor = (input: string): string => {
    const previous = keyRef.current;
    if (previous?.input === input) return previous.key;
    const key = crypto.randomUUID();
    keyRef.current = { input, key };
    return key;
  };

  const save = async (input: string, time: RescheduleTime) => {
    if (busy || sendingRef.current) return;
    if (blockedReason !== null) {
      onBlockedTap();
      return;
    }
    setRejected(null);
    sendingRef.current = true;
    const outcome = await onSave({ idempotency_key: keyFor(input), ...time });
    sendingRef.current = false;
    switch (outcome.kind) {
      case 'done':
        return;
      case 'failed':
        if (outcome.failure !== 'network' && outcome.failure !== 'timeout') keyRef.current = null;
        return;
      case 'rejected':
        keyRef.current = null;
        setRejected(REJECTED_TEXT[outcome.error]);
        return;
    }
  };

  const title = target.orderType === 'delivery' ? 'Lieferzeit ändern' : 'Abholzeit ändern';
  const options = load.kind === 'ready' ? load.options : null;
  return (
    <>
      {/* Tipp neben das Blatt führt zurück; Tastatur hat Escape und „Zurück“. */}
      <div className="scrim" aria-hidden="true" onClick={() => onBackRef.current()} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss */}
      <aside
        className="sheet sheet--line"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
      >
        <div className="sheet__head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
          <button type="button" className="btn sheet__close" onClick={onBack}>
            Zurück
          </button>
        </div>
        <p className="cancel__what">
          <b>
            Bestellung {target.orderNumber} · {ORDER_TYPE_LABEL[target.orderType]}
          </b>
        </p>
        {load.kind === 'loading' ? <p role="status">Zeiten werden geladen…</p> : null}
        {load.kind === 'failed' ? (
          <div className="sheet__state">
            <p>Die Zeiten ließen sich nicht laden.</p>
            <div className="empty__acts">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  setLoad({ kind: 'loading' });
                  setAttempt((n) => n + 1);
                  headingRef.current?.focus();
                }}
              >
                Erneut versuchen
              </button>
            </div>
          </div>
        ) : null}
        {load.kind === 'gone' ? (
          <p className="sheet__hint">
            Die Zeit dieser Bestellung lässt sich nicht mehr ändern: Sie ist beendet oder gehört zu
            einem anderen Tag.
          </p>
        ) : null}
        {options?.kind === 'minutes' ? (
          <div className="cancel">
            <div className="timepick__grid" role="group" aria-labelledby={titleId}>
              {options.options.map((option) => {
                const current = option.minutes === options.confirmed_minutes;
                return (
                  <button
                    key={option.minutes}
                    type="button"
                    className="btn timepick__opt"
                    aria-pressed={current}
                    aria-busy={busy || undefined}
                    aria-disabled={blockedReason !== null ? true : undefined}
                    aria-describedby={blockedReason !== null ? whyId : undefined}
                    onClick={() =>
                      void save(`minutes:${option.minutes}`, { confirmed_minutes: option.minutes })
                    }
                  >
                    <b>{formatClock(option.due_at, timezone)}</b>
                    <span>
                      {current ? 'jetzt · ' : ''}
                      {minutesLabel(option.minutes)}
                    </span>
                  </button>
                );
              })}
            </div>
            {options.options.length === 0 ? (
              <p className="sheet__hint">Alle Zeiten des Rasters sind schon vorbei.</p>
            ) : null}
          </div>
        ) : null}
        {options?.kind === 'requested' ? (
          <div className="cancel">
            <div className="field">
              <label className="field__label" htmlFor={clockId}>
                Uhrzeit
              </label>
              <input
                id={clockId}
                className="field__input"
                type="time"
                autoComplete="off"
                readOnly={busy}
                aria-invalid={rejected === null ? undefined : true}
                aria-describedby={rejected === null ? clockHintId : `${clockHintId} ${rejectedId}`}
                value={clock ?? options.clock}
                onChange={(event) => {
                  setClock(event.target.value);
                  setRejected(null);
                }}
              />
              <p className="field__hint" id={clockHintId}>
                Die Vorbestellung bleibt am selben Tag.
              </p>
            </div>
          </div>
        ) : null}
        <div className="sheet__actions">
          {rejected !== null ? (
            <p className="blocked" role="alert" id={rejectedId}>
              {rejected}
            </p>
          ) : null}
          {failure !== null ? (
            <p className="blocked" role="alert">
              {COMMAND_FAILURE_TEXT[failure]}
            </p>
          ) : null}
          {blockedReason !== null ? (
            <p className="blocked" id={whyId}>
              {blockedReason}
            </p>
          ) : null}
          {options?.kind === 'requested' ? (
            <button
              type="button"
              className="btn btn--primary btn--big"
              aria-busy={busy}
              aria-disabled={blockedReason !== null ? true : undefined}
              aria-describedby={blockedReason !== null ? whyId : undefined}
              onClick={() => {
                const value = clock ?? options.clock;
                if (value === '') {
                  setRejected('Erst die Uhrzeit wählen.');
                  return;
                }
                void save(`clock:${value}`, { requested_clock: value });
              }}
            >
              {busy ? 'Wird gespeichert …' : 'Uhrzeit speichern'}
            </button>
          ) : null}
        </div>
        <BlockedSaidRegion said={blockedSaid} />
      </aside>
    </>
  );
}

type RescheduleTime = { readonly confirmed_minutes: number } | { readonly requested_clock: string };
