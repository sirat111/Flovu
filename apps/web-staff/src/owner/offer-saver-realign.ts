import type { OwnerOffer } from '@fluvo/schemas';
import { patchOf } from './offer-form';
import { realignOf, type RealignCause, type Realigned } from './offer-realign';
import type { PickMenu } from './offer-menu';
import { editKey, GONE_TEXT, KEYS, SAVED_RULE, validate } from './offer-sheet-text';
import { PAGE_TITLE_KEY } from './offer-toggle-text';
import type { RequestFocus } from './offers-page-hooks';
import type { ReloadOutcome } from './use-offers-load';
import type { SendKind } from './use-offer-send';
import type { FormSheet, useOfferSheet } from './use-offer-sheet';

// Beim Ändern nach einem veralteten Stand oder unklaren Ausgang: Liste neu laden und das offene Blatt am neuen Stand
// ausrichten (`realignOf`). Steht das Angebot unverändert da, lag die Ablehnung nicht an einem anderen Gerät: Dann
// wird die Karte neu geladen und gezeigt, welches neu gewählte Gericht nicht mehr darauf steht.

export interface RealignContext {
  readonly sheets: Pick<ReturnType<typeof useOfferSheet>, 'drop' | 'update'>;
  readonly loadMenu: () => Promise<PickMenu | null>;
  readonly labelOf: (itemId: string) => string;
  readonly reload: () => Promise<ReloadOutcome>;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly setPageNote: (text: string | null) => void;
  readonly isMounted: () => boolean;
  // Gibt den Idempotenz-Schlüssel frei: Es bleibt nichts zu senden, was er wiederholen dürfte.
  readonly releaseKey: (kind: SendKind) => void;
}

export const UNCHANGED_REJECTED =
  'Das ließ sich nicht speichern, obwohl das Angebot unverändert ist. Vielleicht steht ein neu gewähltes Gericht oder eine Größe nicht mehr auf der Karte. Bitte prüfen.';

async function explainUnchanged(ctx: RealignContext, current: FormSheet, offer: OwnerOffer) {
  const { sheets } = ctx;
  const patch = patchOf(current.form, offer);
  const adds = patch.add_items !== undefined || patch.add_excluded_item_ids !== undefined;
  const fresh = adds ? await ctx.loadMenu() : null;
  if (!ctx.isMounted()) return;
  const checked = fresh === null ? null : validate(current.form, fresh, offer, ctx.labelOf);
  if (checked !== null && checked.focus !== null && Object.keys(checked.errors.items).length > 0) {
    const { errors, focus, say } = checked;
    sheets.update(current.token, (s) => ({ ...s, base: offer, form: { ...s.form, errors } }));
    ctx.requestFocus(focus);
    if (say !== null) ctx.announce(say);
    return;
  }
  sheets.update(current.token, (s) => ({
    ...s,
    base: offer,
    form: { ...s.form, errors: { ...s.form.errors, form: UNCHANGED_REJECTED } },
  }));
  ctx.requestFocus(KEYS.formError);
}

export const NOT_CREATED = 'Das Angebot steht nicht in der Liste. Bitte noch einmal speichern.';

// `onUnchanged`: was gilt, wenn das Angebot unverändert dasteht (etwa ein Fehler am Gericht); sonst die Karte prüfen.
export async function realignSheet(
  ctx: RealignContext,
  current: FormSheet,
  base: OwnerOffer,
  cause: RealignCause,
  onUnchanged: (() => Promise<void>) | null = null,
) {
  const reloaded = await ctx.reload();
  if (!ctx.isMounted()) return;
  const result = realignOf(current.form, base, reloaded, cause, current.conflicts);
  await applyRealigned(ctx, current, base, cause, result, onUnchanged);
}

// Nach einer Erfolgsantwort und dem Neuladen: Zeigt die Liste den Erfolg? Der Server beantwortet eine Wiederholung
// unter altem Schlüssel mit Erfolg, ohne zu schreiben; verglichen werden nur gesendete mit gelesenen Werten. `false`:
// kein Erfolg, das Blatt bleibt offen und ist neu ausgerichtet. Scheitert das Neuladen, gilt die Antwort des Servers.
export async function confirmSaved(
  ctx: RealignContext,
  current: FormSheet,
  offerId: string,
  reloaded: ReloadOutcome,
): Promise<boolean> {
  if (reloaded.kind !== 'ok') return true;
  const listed = reloaded.data.offers.some((offer) => offer.id === offerId);
  const { base } = current;
  if (base === null) {
    if (listed) return true;
    ctx.sheets.update(current.token, (s) => ({
      ...s,
      form: { ...s.form, errors: { ...s.form.errors, form: NOT_CREATED } },
    }));
    ctx.requestFocus(KEYS.formError);
    return false;
  }
  // Steht das Angebot nicht mehr da, ist auch nichts gespeichert, was gilt.
  if (!listed) {
    closeGone(ctx, current);
    return false;
  }
  const result = realignOf(current.form, base, reloaded, 'unsaved', current.conflicts);
  if (result.kind === 'reached') return true;
  await applyRealigned(ctx, current, base, 'unsaved', result, null);
  return false;
}

function closeGone(ctx: RealignContext, current: FormSheet) {
  // Ein späteres Speichern mit gleichem Inhalt ist eine neue Absicht, keine Wiederholung.
  ctx.releaseKey('update');
  ctx.sheets.drop(current.token);
  ctx.setPageNote(GONE_TEXT);
  ctx.announce(GONE_TEXT);
  ctx.requestFocus(PAGE_TITLE_KEY);
}

async function applyRealigned(
  ctx: RealignContext,
  current: FormSheet,
  base: OwnerOffer,
  cause: RealignCause,
  result: Realigned,
  onUnchanged: (() => Promise<void>) | null,
) {
  const { sheets, announce, requestFocus } = ctx;
  switch (result.kind) {
    case 'session_expired':
      return;
    case 'gone':
      closeGone(ctx, current);
      return;
    case 'reached': {
      const { name } = result.offer;
      ctx.releaseKey('update');
      sheets.drop(current.token);
      announce(
        cause === 'unclear'
          ? `${name} gespeichert. ${SAVED_RULE}`
          : `${name} ist schon so gespeichert.`,
        true,
      );
      requestFocus(editKey(base.id));
      return;
    }
    case 'open':
      sheets.update(current.token, (s) => ({
        ...s,
        base: result.offer,
        form: result.form,
        conflicts: result.conflicts,
        notice: result.notice,
      }));
      requestFocus(KEYS.notice);
      return;
    case 'unchanged':
      if (onUnchanged === null) await explainUnchanged(ctx, current, result.offer);
      else await onUnchanged();
      return;
    case 'kept':
      sheets.update(current.token, (s) => ({ ...s, notice: result.notice }));
      requestFocus(KEYS.notice);
      return;
  }
}
