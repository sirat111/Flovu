import { useEffect, useRef, useState } from 'react';
import type { QuoteLine } from '@fluvo/schemas';
import { InfoIcon } from '../icons';
import { ComboSuggestions } from './ComboSuggestions';
import type { MenuEntry } from './menu-entries';
import type { TicketCombos } from './OrderTicket';
import { longDay, shortDay } from './time-text';
import {
  chooseComboSuggestion,
  isLocked,
  releaseCombo,
  type ComboRelease,
  type DraftWhen,
  type OrderDraft,
  type PieceGroup,
} from './order-draft';
import { nextSaid } from './announcements';
import {
  comboBlockText,
  comboCoreText,
  comboGroupsOf,
  comboTitle,
  comboWhyText,
  droppedComboTexts,
  rejectedComboOf,
  suggestionRowsOf,
  suggestionsOf,
  type ComboGroupView,
  type ComboTextContext,
  type SuggestionRow,
} from './ticket-combos';
import { LIMIT_TEXT } from './limit-text';
import type { DraftFocus, FocusTarget } from './use-draft-focus';
import type { SetSaid } from './use-draft-announcements';
import type { OrderPreview } from './use-order-preview';

// Kombi am Bestellzettel der Seite „Neue Bestellung“ (ADR 0065 Punkt 6, Nachtrag 2026-11-19; Prototyp
// annahme-bestellung): Vorschläge, Wählen, Lösen, die Gruppen und ihre Ablehnung, mit Fokus und Ansagen wie im
// Prototyp. „Wählen“ prüft gegen den Schlüssel der stehenden Antwort, nie gegen den Zettel beim Tippen: Nur dann gilt
// der Vorschlag für genau diesen Stand. Alle Beträge nennt der Server.

// Kurz nach „Wählen“ nimmt die Vorschlagszeile keinen zweiten Tipp an (Prototyp `COMBO_PICK_PAUSE_MS`).
export const COMBO_PICK_PAUSE_MS = 700;

const STALE_TEXT = 'Der Vorschlag gilt nicht mehr für diesen Zettel. Er wird neu berechnet.';

// Was die Seite über den Zettel weiß.
interface Facts {
  readonly draft: OrderDraft;
  readonly preview: OrderPreview;
  readonly serverLines: readonly QuoteLine[] | null;
  // Für „2 von 4 Margherita“: der Name des Gerichts aus der Karte, sonst aus der Rechnung.
  readonly entries: ReadonlyMap<string, MenuEntry>;
  // Tag der Bestellung: bei einer Vorbestellung mit Datum dieses, sonst heute.
  readonly when: DraftWhen;
  readonly today: string;
  // Ein Blatt ist offen: Wählen geht dann nicht.
  readonly sheetOpen: boolean;
}

// Die Fokusziele, die die Kombi braucht: „Kombi lösen“, „Wählen“ und die Überschrift des Zettels.
export type ComboFocusTarget = Extract<FocusTarget, { readonly combo: string }> | 'ticket';

// Womit die Seite antwortet. `releaseOf`: wie „Kombi lösen“ den Entwurf ändert; ohne Angabe `releaseCombo`.
interface Page {
  readonly onDraftChange: (expected: OrderDraft, next: OrderDraft) => boolean;
  readonly setSaid: SetSaid;
  readonly focus: Pick<DraftFocus, 'ticketHeadingRef' | 'rootRef'> & {
    readonly requestFocus: (target: ComboFocusTarget) => void;
  };
  readonly releaseOf?: (draft: OrderDraft, comboId: string) => ComboRelease;
}

function itemNameAtOf(input: Facts): (index: number) => string {
  return (index) => {
    const line = input.draft.lines[index];
    const entry = line === undefined ? undefined : input.entries.get(line.variantId);
    return entry?.item.name ?? input.serverLines?.[index]?.item_name ?? 'Stück';
  };
}

function contextOf(input: Facts): ComboTextContext {
  const { date } = input.draft.time;
  const day = input.when === 'preorder' && date !== '' ? date : input.today;
  return { day: shortDay(day), dayLong: longDay(day), orderType: input.draft.orderType };
}

// Während neu gerechnet wird, bleibt die Vorschlagszeile gesperrt stehen: Sonst sprängen Summe und „Bestellung anlegen“
// bei jedem Tipp. Ohne Verbindung, nach einem Fehler oder ohne Positionen gibt es keinen Vorschlag.
function keepsRows(preview: OrderPreview['state']): boolean {
  return (
    preview.kind === 'pending' || preview.kind === 'expired' || preview.kind === 'rate_limited'
  );
}

function sheetComboIn(groups: readonly ComboGroupView[], group: PieceGroup | null) {
  if (group?.comboId === undefined) return null;
  const view = groups.find((candidate) => candidate.combo.comboId === group.comboId);
  if (view === undefined) return null;
  return {
    name: view.name,
    applied: view.state.kind === 'applied',
    carried: view.combo.carriedGroupNo !== undefined,
  };
}

export function useTicketCombos(input: Facts, page: Page) {
  const { draft, preview, serverLines } = input;
  const { requestFocus, ticketHeadingRef, rootRef } = page.focus;
  const say = (text: string) => page.setSaid(nextSaid(text));
  const locked = isLocked(draft);
  const itemNameAt = itemNameAtOf(input);
  const context = contextOf(input);
  const groups = comboGroupsOf(draft, preview.state, serverLines);
  const current = suggestionRowsOf(suggestionsOf(preview.state), draft, itemNameAt);
  const [expanded, setExpanded] = useState(false);
  // Kurz nach „Wählen“ gesperrt, auch wenn die neue Antwort schon da ist und ein anderer Vorschlag unter den Finger
  // rückt.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setBusy(false), COMBO_PICK_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  const ready = preview.state.kind === 'ready';
  // Die Zeile der letzten Antwort (nach „Wählen“ ohne den gewählten Vorschlag), für die Zeit bis zur nächsten.
  const [held, setHeld] = useState<{
    readonly source: OrderPreview['state'];
    readonly rows: readonly SuggestionRow[];
  }>({ source: preview.state, rows: current });
  if (ready && held.source !== preview.state) setHeld({ source: preview.state, rows: current });
  const rows = ready ? current : keepsRows(preview.state) ? held.rows : [];

  const choose = (row: SuggestionRow) => {
    if (busy || !ready || input.sheetOpen) return;
    const basisKey = ready ? preview.versionKey : '';
    const pick = chooseComboSuggestion(draft, row.suggestion, basisKey);
    if (!pick.ok) {
      if (pick.reason === 'stale') {
        preview.retry();
        say(STALE_TEXT);
      } else say(LIMIT_TEXT[pick.reason]);
      return;
    }
    if (!page.onDraftChange(draft, pick.draft)) return;
    setBusy(true);
    setHeld({
      source: preview.state,
      rows: suggestionRowsOf(
        current.filter((other) => other !== row).map((other) => other.suggestion),
        draft,
        itemNameAt,
      ).map((other) => ({ ...other, split: null })),
    });
    setExpanded(false);
    requestFocus({ combo: pick.comboId, button: 'release' });
    say(
      `${comboTitle(row.suggestion.name)} gewählt.${row.split === null ? '' : ` ${row.split} in der Kombi.`}`,
    );
  };

  // Nach „Kombi lösen“: Gilt die Kombi noch, steht sie mit der nächsten Antwort wieder als Vorschlag da; dann geht der
  // Fokus auf ihr „Wählen“ (die weiteren klappen dafür auf), solange er noch auf dem Zettel steht.
  const awaitPickRef = useRef<string | null>(null);
  // Schlüssel des „Wählen“, das den Fokus bekommt, sobald es sichtbar gezeichnet ist (nach dem Aufklappen).
  const pickFocusRef = useRef<string | null>(null);
  const release = (comboId: string) => {
    const view = groups.find((candidate) => candidate.combo.comboId === comboId);
    if (view === undefined) return;
    const result = (page.releaseOf ?? releaseCombo)(draft, comboId);
    if (!result.ok) {
      if (result.reason === 'locked') say(LIMIT_TEXT.locked);
      return;
    }
    if (!page.onDraftChange(draft, result.draft)) return;
    awaitPickRef.current = view.combo.offerId;
    requestFocus('ticket');
    say(`${comboTitle(view.name)} gelöst. Preise nach Karte.`);
  };
  useEffect(() => {
    // Ein Ziel der vorigen Antwort gilt mit der nächsten nicht mehr.
    pickFocusRef.current = null;
    const offerId = awaitPickRef.current;
    if (offerId === null || preview.state.kind !== 'ready') return;
    awaitPickRef.current = null;
    if (document.activeElement !== ticketHeadingRef.current) return;
    const at = current.findIndex((row) => row.key === offerId);
    if (at < 0) return;
    pickFocusRef.current = offerId;
    if (at > 0) setExpanded(true);
    // Auslöser ist allein die Antwort; `current` gehört zu ihr.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview.state]);
  // Nach jedem Zeichnen: Steht das „Wählen“ sichtbar da, bekommt es den Fokus.
  useEffect(() => {
    const key = pickFocusRef.current;
    if (key === null) return;
    const button = rootRef.current?.querySelector<HTMLElement>(
      `[data-combo-pick="${CSS.escape(key)}"]`,
    );
    // Ohne Vorschlagszeile gibt es nichts mehr zu fokussieren; ein zugeklapptes „Wählen“ wartet aufs Aufklappen.
    if (button === null || button === undefined) {
      pickFocusRef.current = null;
      return;
    }
    if (button.closest('[hidden]') !== null) return;
    pickFocusRef.current = null;
    button.focus();
  });

  // Ablehnung: einmal beim Wechsel ansagen, nur der Kern (Prototyp `comboCore`); gilt die Kombi danach wieder, kurz
  // auch das. Nur Antworten zählen: Während neu gerechnet wird, bleibt der Stand.
  const rejected = rejectedComboOf(groups);
  const rejectionKey = rejected === null ? '' : `${rejected.combo.comboId}|${rejected.state.error}`;
  const [saidKey, setSaidKey] = useState(() => (ready ? rejectionKey : ''));
  if (ready && saidKey !== rejectionKey) {
    setSaidKey(rejectionKey);
    if (rejected !== null) {
      page.setSaid(nextSaid(comboCoreText(rejected.name, rejected.state.error, context)));
    } else {
      const back = groups.find((view) => saidKey.startsWith(`${view.combo.comboId}|`));
      if (back !== undefined) page.setSaid(nextSaid(`${comboTitle(back.name)} gilt wieder.`));
    }
  }

  const whyOf = (view: ComboGroupView): string | null =>
    view.state.kind === 'rejected' ? comboWhyText(view.state.error, context) : null;

  const again =
    draft.droppedCombo === null
      ? false
      : current.some((row) => row.suggestion.offer_id === draft.droppedCombo?.offerId);
  const dropped = draft.droppedCombo === null ? null : droppedComboTexts(draft.droppedCombo, again);

  // Die Gruppe der Stücke im Positionsblatt; `null`: frei.
  const sheetComboOf = (group: PieceGroup | null) => sheetComboIn(groups, group);

  const ticket: TicketCombos = {
    groups,
    whyOf,
    onRelease: locked ? undefined : release,
    hint: locked ? null : (
      <ComboSuggestions
        rows={rows}
        busy={busy || !ready}
        expanded={expanded}
        onToggle={() => setExpanded((open) => !open)}
        onPick={choose}
        againOfferId={again ? (draft.droppedCombo?.offerId ?? null) : null}
        onFocusLost={() => ticketHeadingRef.current?.focus()}
      />
    ),
    notice:
      dropped === null ? null : (
        <div className="note note--info combo-notice">
          <InfoIcon />
          <div>
            <b>{dropped.title}</b>
            <span className="visually-hidden">{dropped.detail}</span>
          </div>
        </div>
      ),
  };

  return {
    ticket,
    sheetComboOf,
    rejectedCombo:
      rejected === null
        ? null
        : { comboId: rejected.combo.comboId, text: comboBlockText(rejected.name) },
  };
}
