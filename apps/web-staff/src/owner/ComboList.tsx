import type { OwnerCombo, OwnerCombosResponse } from '@fluvo/schemas';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { loadOutageText, outageCauseOf } from '../connectivity/outage-cause';
import { AlertIcon, ChevronIcon, InfoIcon, MinusIcon, PlusIcon, TickIcon } from '../icons';
import { formatCents } from '../orders/format';
import { useWriteLock } from '../operator/write-lock';
import { ActButton, EVERY_TAP } from './ActButton';
import { COMBO_KEYS, comboEditKey, comboToggleKey } from './combo-check';
import { piecesOf } from './combo-form';
import {
  COMBO_RULE,
  comboNotes,
  comboStateWord,
  comboText,
  componentIssues,
  isIncomplete,
  orderedCombos,
  unreadableCombosText,
} from './combo-text';
import { WarningNote } from './OfferList';
import { daysText, NOT_TODAY_TEXT, typesText } from './offers-text';
import type { ComboEditing } from './use-combo-editing';
import type { ComboListState } from './use-combo-page';

// Abschnitt „Kombis“ unter den Tagespreisen (Prototyp inhaber-angebote/kombi.js): Zahl im Kopf mit eigenem „Kombi
// anlegen“, je Kombi eine Karte. Was an einer Kombi nicht stimmt, steht an ihrer Karte, so wie der Server es meldet;
// die Hinweise eines Bestandteils stehen in einer Zeile zum Aufklappen, damit die Karte auf dem Handy kurz bleibt.

const COMBOS_SUBJECT = { name: 'Die Kombis', plural: true, pronoun: 'Sie' } as const;

export const COMBOS_LOADING_WHY = 'Die Kombis werden gerade geladen.';
export const COMBOS_FAILED_WHY =
  'Die Kombis sind nicht geladen. Erst erneut versuchen, dann ändern.';

export interface ComboListProps {
  readonly headingId: string;
  readonly list: ComboListState;
  readonly editing: Pick<ComboEditing, 'openNew' | 'openEdit'>;
  readonly connection: ConnectionStatus;
  // Ändern geht gerade nicht (offline, Server gestört, Schalten läuft).
  readonly why: string | null;
  // Sperrgrund für „Kombi anlegen“: ohne Verbindung; Bearbeiten öffnet immer.
  readonly newWhy: string | null;
  readonly onBlocked: (why: string) => void;
}

function titleOf(load: ComboListState['load']): string {
  if (load.kind !== 'ready') return 'Kombis';
  const count = load.data.combos.length;
  return count === 0 ? 'Noch keine Kombis' : `Kombis · ${count}`;
}

function Body(props: ComboListProps) {
  const { list } = props;
  const { load } = list;
  if (load.kind === 'loading') {
    return (
      <p className="panel__hint" role="status">
        Kombis werden geladen…
      </p>
    );
  }
  if (load.kind === 'failed') {
    if (isOffline(props.connection)) {
      return (
        <p className="panel__hint" role="status">
          {loadOutageText(COMBOS_SUBJECT, outageCauseOf(props.connection))}
        </p>
      );
    }
    return (
      <div className="note note--error" role="alert">
        <AlertIcon />
        <div>
          <b>Kombis nicht geladen</b>
          <span>
            Der Server hat nicht geantwortet. Die Annahme kann die gespeicherten Kombis trotzdem
            wählen.
          </span>
        </div>
        <div className="note__acts">
          <ActButton
            label={list.retrying ? 'Wird geladen…' : 'Erneut versuchen'}
            why={list.retrying ? COMBOS_LOADING_WHY : null}
            busy={list.retrying}
            focusKey={COMBO_KEYS.retry}
            counts={EVERY_TAP}
            onBlocked={props.onBlocked}
            onPress={() => void list.retry()}
          />
        </div>
      </div>
    );
  }
  const { combos, unreadable } = load.data;
  const on = combos.filter((combo) => combo.active).length;
  return (
    <>
      {combos.length === 0 ? (
        <>
          <p>
            Eine Kombi bündelt mehrere Gerichte zu einem Preis, zum Beispiel zwei große Pizzen,
            einen Salat und eine Cola für 25,90 €.
          </p>
          <p className="panel__hint">
            Passt eine Bestellung, bekommt die Annahme die Kombi vorgeschlagen und wählt sie aus;
            vorgeschlagen wird sie nur, wenn der Gast damit spart.
          </p>
        </>
      ) : (
        <>
          <p className="panel__hint">{`${on} von ${combos.length} an. ${COMBO_RULE}`}</p>
          {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- `list-style: none` lässt manche Vorleser die Liste sonst fallen */}
          <ul className="ocards" role="list">
            {orderedCombos(combos).map((combo) => (
              <ComboCard
                key={combo.id}
                idBase={`${props.headingId}-${combo.id}`}
                combo={combo}
                why={props.why}
                busy={list.toggle.busyId === combo.id}
                failure={list.failure?.offerId === combo.id ? list.failure.text : null}
                onBlocked={props.onBlocked}
                onToggle={() => void list.toggle.toggle(combo)}
                onEdit={() => props.editing.openEdit(combo)}
              />
            ))}
          </ul>
        </>
      )}
      {unreadable.length === 0 ? null : (
        <WarningNote note={unreadableCombosText(unreadable.length)} />
      )}
    </>
  );
}

export function ComboList(props: ComboListProps) {
  const { list, headingId } = props;
  const { load } = list;
  const loadWhy =
    load.kind === 'loading'
      ? COMBOS_LOADING_WHY
      : load.kind === 'failed'
        ? COMBOS_FAILED_WHY
        : null;
  const pageFailure = list.failure?.offerId === null ? list.failure.text : list.note;
  return (
    <section className="panel owner-offers" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId} tabIndex={-1} data-focus-key={COMBO_KEYS.list}>
          {titleOf(load)}
        </h2>
        <ActButton
          label="Kombi anlegen"
          icon={<PlusIcon />}
          popup
          why={props.newWhy ?? loadWhy}
          focusKey={COMBO_KEYS.newCombo}
          counts={EVERY_TAP}
          onBlocked={props.onBlocked}
          onPress={props.editing.openNew}
        />
      </div>
      {pageFailure === null ? null : (
        <div className="note note--error">
          <AlertIcon />
          <div>
            <span>{pageFailure}</span>
          </div>
        </div>
      )}
      <Body {...props} />
    </section>
  );
}

function ComboCard({
  idBase,
  combo,
  why,
  busy,
  failure,
  onBlocked,
  onToggle,
  onEdit,
}: {
  readonly idBase: string;
  readonly combo: OwnerCombo;
  readonly why: string | null;
  readonly busy: boolean;
  readonly failure: string | null;
  readonly onBlocked: (why: string) => void;
  readonly onToggle: () => void;
  readonly onEdit: () => void;
}) {
  const incomplete = isIncomplete(combo);
  const writeLock = useWriteLock('offers');
  const notes = comboNotes(combo);
  const notToday = combo.active && !combo.applies_today;
  const sum = combo.cheapest_list_price_sum_cents;
  const stateId = `${idBase}-state`;
  const noteIds = notes.warnings.map((_note, index) => `${idBase}-note-${index}`);
  const issueIds = combo.components.flatMap((_component, index) =>
    componentIssues(combo, index).length === 0 ? [] : [`${idBase}-issue-${index}`],
  );
  const failureId = `${idBase}-failure`;
  const described = [
    stateId,
    ...noteIds,
    ...issueIds,
    ...(failure === null ? [] : [failureId]),
  ].join(' ');
  return (
    <li className="ocard">
      <div className="ocard__head">
        <h3 className="ocard__name">{combo.name}</h3>
        <span
          id={stateId}
          className={incomplete ? 'ocard__state ocard__state--warn' : 'ocard__state'}
        >
          {incomplete ? <AlertIcon /> : combo.active ? <TickIcon /> : <MinusIcon />}
          {comboStateWord(combo)}
        </span>
      </div>
      <p className="ocard__price">
        {formatCents(combo.price_cents)}
        <span> für alles</span>
      </p>
      <dl className="ocard__vals">
        <div>
          <dt>Tage</dt>
          <dd>
            {daysText(combo.weekdays, combo.holidays)}
            {notToday ? ` · ${NOT_TODAY_TEXT}` : ''}
          </dd>
        </div>
        <div>
          <dt>Bestellarten</dt>
          <dd>{typesText(combo.order_types)}</dd>
        </div>
        <div className="ocard__wide">
          <dt>{`Bestandteile · ${piecesOf(combo.components)} Stück`}</dt>
          <dd>{comboText(combo)}</dd>
        </div>
        {sum === null ? null : (
          <div className="ocard__wide">
            <dt>Einzeln laut Karte</dt>
            <dd>{`ab ${formatCents(sum)} ohne Extras`}</dd>
          </div>
        )}
      </dl>
      {notes.warnings.map((note, index) => (
        <WarningNote key={note.title} id={`${idBase}-note-${index}`} note={note} />
      ))}
      {notes.info.map((note) => (
        <div key={note.title} className="note note--info">
          <InfoIcon />
          <div>
            <b>{note.title}</b>
            <span>{note.detail}</span>
          </div>
        </div>
      ))}
      {combo.components.map((_component, index) => (
        <IssueLine key={index} id={`${idBase}-issue-${index}`} combo={combo} index={index} />
      ))}
      {failure === null ? null : (
        <div className="note note--error" id={failureId}>
          <AlertIcon />
          <div>
            <span>{failure}</span>
          </div>
        </div>
      )}
      <div className="ocard__acts">
        <ActButton
          label={busy ? 'Wird gespeichert…' : combo.active ? 'Ausschalten' : 'Einschalten'}
          srLabel={combo.name}
          why={why}
          busy={busy}
          describedBy={described}
          focusKey={comboToggleKey(combo.id)}
          counts={EVERY_TAP}
          onBlocked={onBlocked}
          onPress={onToggle}
        />
        {/* Die Karte zeigt, was gespeichert ist; ohne Befugnis im Betreiber-Zugriff öffnet sich deshalb kein Blatt. */}
        <ActButton
          label="Bearbeiten"
          srLabel={combo.name}
          why={writeLock}
          popup
          focusKey={comboEditKey(combo.id)}
          counts={EVERY_TAP}
          onBlocked={onBlocked}
          onPress={onEdit}
        />
      </div>
    </li>
  );
}

// Die Hinweise eines Bestandteils als eine Zeile: der erste mit der Zahl der weiteren, aufgeklappt alle.
function IssueLine({
  id,
  combo,
  index,
}: {
  readonly id: string;
  readonly combo: OwnerCombo;
  readonly index: number;
}) {
  const issues = componentIssues(combo, index);
  const [first] = issues;
  if (first === undefined) return null;
  const more = issues.length - 1;
  const what =
    more === 0
      ? first.title
      : `${first.title} · ${more} ${more === 1 ? 'weiterer Hinweis' : 'weitere Hinweise'}`;
  return (
    <details className="kwarn">
      <summary>
        <AlertIcon />
        <span id={id}>
          <b>{`Bestandteil ${index + 1}:`}</b> {what}
        </span>
        <ChevronIcon className="icon" />
      </summary>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- `list-style: none` lässt manche Vorleser die Liste sonst fallen */}
      <ul className="kwarn__list" role="list">
        {issues.map((issue) => (
          <li key={issue.title}>
            <b>{issue.title}</b> {issue.detail}
          </li>
        ))}
      </ul>
    </details>
  );
}
