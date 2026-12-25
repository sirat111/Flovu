import type { OwnerOffer, OwnerOffersResponse } from '@fluvo/schemas';
import { isDirty, isStarted } from './offer-form';
import type { PickMenu } from './offer-menu';
import { dishFinder, type SheetControls } from './offer-sheet-controls';
import { editKey, KEYS, MENU_MISSING_WHY, UNCHANGED_WHY } from './offer-sheet-text';
import type { RequestFocus, Said } from './offers-page-hooks';
import { OfferFormView } from './OfferFormView';
import { OfferSheet, RemoveAsk } from './OfferSheet';
import type { useOfferActions } from './use-offer-actions';
import type { OfferMenuState } from './use-offer-menu';
import type { FormSheet, useOfferSheet } from './use-offer-sheet';
import { BUSY_WHY, type ShownFailure, type ToggleFocus } from './use-offer-toggle';

// Das offene Blatt der Seite „Angebote“ mit allem, was es aus dem Stand der Seite braucht: das Angebot im zuletzt
// geladenen Stand, die Hinweise des Servers, Sperrgründe und den Schalt-Weg der Liste. Speichern, Entfernen und
// Schalten sperren sich gegenseitig.

export interface SheetHostProps {
  readonly ids: string;
  readonly sheets: ReturnType<typeof useOfferSheet>;
  readonly actions: ReturnType<typeof useOfferActions>;
  readonly data: OwnerOffersResponse | null;
  readonly menuState: OfferMenuState;
  readonly loadMenu: () => Promise<PickMenu | null>;
  readonly said: Said | null;
  // Ändern geht gerade nicht (offline, Server gestört).
  readonly changeWhy: string | null;
  readonly busyId: string | null;
  readonly toggleFailure: ShownFailure | null;
  readonly announce: (text: string) => void;
  readonly lastSaidId: () => number;
  readonly requestFocus: RequestFocus;
  readonly toggle: (offer: OwnerOffer, focus?: ToggleFocus) => Promise<void>;
}

function titleOf(sheets: SheetHostProps['sheets']): string {
  const { sheet } = sheets;
  if (sheet === null) return '';
  if (sheet.kind === 'unreadable') return `Nicht lesbares Angebot ${sheet.index} entfernen?`;
  const name = sheet.base?.name ?? 'Neues Angebot';
  return sheet.ask ? `${name} entfernen?` : name;
}

// Warum „Speichern“ bzw. „Anlegen“ gerade nicht geht; `null`: frei.
function saveWhy(sheet: FormSheet, menu: PickMenu | null, blocked: string | null): string | null {
  if (blocked !== null) return blocked;
  if (sheet.base === null) return menu === null ? MENU_MISSING_WHY : null;
  return isDirty(sheet.form, sheet.base) ? null : UNCHANGED_WHY;
}

function isChanged(sheet: FormSheet): boolean {
  return sheet.base === null ? isStarted(sheet.form) : isDirty(sheet.form, sheet.base);
}

export function OfferSheetHost(props: SheetHostProps) {
  const { sheets, actions, data, changeWhy } = props;
  const { sheet } = sheets;
  if (sheet === null) return null;
  const base = sheet.kind === 'form' ? sheet.base : null;
  const current =
    base === null ? null : (data?.offers.find((offer) => offer.id === base.id) ?? base);
  const busyWhy = actions.busy || props.busyId !== null ? BUSY_WHY : null;
  const removeWhy = changeWhy ?? busyWhy;
  const asking = sheet.kind === 'unreadable' || sheet.ask;
  const consequencesId = `${props.ids}-consequences`;
  return (
    <OfferSheet
      ids={props.ids}
      title={titleOf(sheets)}
      describedBy={asking ? consequencesId : null}
      said={props.said}
      // Solange gesendet wird, bleibt das Blatt offen und sagt warum.
      changed={busyWhy === null && sheet.kind === 'form' && isChanged(sheet)}
      asks={asking}
      onBack={sheets.back}
    >
      {(counts, leave) => {
        if (sheet.kind === 'unreadable' || sheet.ask) {
          return (
            <RemoveAsk
              consequencesId={consequencesId}
              active={current?.active ?? false}
              why={removeWhy}
              error={sheet.askError}
              counts={counts}
              onBlocked={props.announce}
              onRemove={() => void actions.remove(removeWhy)}
              onOffInstead={() => {
                if (current === null) return;
                leave(() => {
                  sheets.drop(sheet.token);
                  // Der Knopf verschwindet mit dem Blatt; der Fokus geht danach auf „Bearbeiten“ des Angebots.
                  void props.toggle(current, { always: editKey(current.id) });
                });
              }}
            />
          );
        }
        const menu = props.menuState.kind === 'ready' ? props.menuState.menu : null;
        const c: SheetControls = {
          ids: props.ids,
          counts,
          say: props.announce,
          lastSaidId: props.lastSaidId,
          requestFocus: props.requestFocus,
          edit: (change) => {
            const why = actions.editLockedWhy();
            if (why !== null) {
              props.announce(why);
              return false;
            }
            sheets.editForm(change);
            return true;
          },
          lockedWhy: actions.busy ? BUSY_WHY : null,
          dishOf: dishFinder(menu, base),
        };
        const why = { change: removeWhy, save: saveWhy(sheet, menu, removeWhy) };
        return (
          <OfferFormView
            c={c}
            sheet={sheet}
            current={current}
            // Ohne „kein kommender Feiertag“: Das ist kein Mangel, sondern ein Hinweis der Liste.
            problems={(data?.incomplete ?? [])
              .filter(
                (issue) => issue.offer_id === base?.id && issue.problem !== 'no_upcoming_holiday',
              )
              .map((issue) => issue.problem)}
            menuState={props.menuState}
            why={why}
            busy={actions.busy}
            toggle={{
              why: removeWhy,
              busy: current !== null && props.busyId === current.id,
              failure:
                props.toggleFailure !== null && props.toggleFailure.offerId === current?.id
                  ? props.toggleFailure.text
                  : null,
              onToggle: () => {
                if (current !== null) void props.toggle(current, { success: KEYS.toggle });
              },
            }}
            onReloadMenu={props.loadMenu}
            onSave={() => void actions.save(why.save)}
            onAskRemove={sheets.askRemove}
          />
        );
      }}
    </OfferSheet>
  );
}
