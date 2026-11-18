import type { OwnerOffersApi } from '../api/owner-offers';
import { cleanName, createBodyOf, patchOf } from './offer-form';
import type { PickMenu } from './offer-menu';
import {
  actionOf,
  type ResultContext,
  type SaveAction,
  type SaveOutcome,
} from './offer-save-result';
import { confirmSaved, realignSheet, type RealignContext } from './offer-saver-realign';
import {
  CHANGED_AFTER_UNCLEAR,
  editKey,
  fieldFocus,
  KEYS,
  SAVED_RULE,
  validate,
  WAITING,
} from './offer-sheet-text';
import { LIST_KEY } from './offer-toggle-text';
import type { useOfferSend } from './use-offer-send';
import type { FormSheet, OfferSheetState, useOfferSheet } from './use-offer-sheet';

// Speichern im Blatt „Angebot“: prüfen, was fehlt; nach einem unklaren Anlegen eine geänderte Eingabe erst nach einem
// Hinweis senden; dann senden (eins zur Zeit) und die Antwort an genau diesem Blatt zeigen. Beim Ändern richtet sich das
// Blatt nach einem veralteten Stand oder unklaren Ausgang am neu geladenen Stand aus. Was gilt, sagt der Server.

type Send = ReturnType<typeof useOfferSend>;

// Antworten, die zeigen, ob das Anlegen geschehen ist. Drossel, Anmeldung und Recht prüft die Route vorher; sie sagen
// darüber nichts.
const PROVES_OUTCOME: readonly SaveOutcome['status'][] = [
  'ok',
  'conflict',
  'not_found',
  'invalid',
  'key_reused',
];

export interface SaveContext extends RealignContext {
  readonly api: OwnerOffersApi;
  readonly sheet: OfferSheetState | null;
  readonly sheets: Pick<ReturnType<typeof useOfferSheet>, 'drop' | 'update' | 'openToken'>;
  readonly menu: PickMenu | null;
  readonly knownLabelOf: (itemId: string) => string | null;
  readonly onSessionExpired: () => void;
  readonly sendKeyed: Send['sendKeyed'];
  readonly heldInput: Send['heldInput'];
  // Der Inhalt eines Anlegens, dessen Ausgang unklar blieb; gilt für die Seite, nicht nur für das Blatt.
  readonly unclearCreate: () => string | null;
  readonly setUnclearCreate: (input: string | null) => void;
  readonly exclusive: (run: () => Promise<void>) => Promise<void>;
}

interface Intent {
  // Inhalt der Absicht: gleicher Inhalt, gleicher Schlüssel.
  readonly input: string;
  readonly send: (onWait: () => void) => Promise<SaveOutcome>;
}

function intentOf(current: FormSheet, ctx: SaveContext): Intent | null {
  const { form, base } = current;
  if (base === null) {
    const body = createBodyOf(form);
    if (body === null) return null;
    const input = JSON.stringify(['create', body]);
    return {
      input,
      send: (onWait) =>
        ctx.sendKeyed(
          'create',
          input,
          (key) => ctx.api.create({ ...body, idempotency_key: key }),
          onWait,
        ),
    };
  }
  const patch = patchOf(form, base);
  const input = JSON.stringify([base.id, patch]);
  return {
    input,
    send: (onWait) =>
      ctx.sendKeyed(
        'update',
        input,
        (key) => ctx.api.update(base.id, { ...patch, idempotency_key: key }),
        onWait,
      ),
  };
}

// Nach einem unklaren Anlegen gibt es das Angebot vielleicht schon: Eine geänderte Eingabe legte sonst still ein
// zweites an — auch nach Schließen und neuem Öffnen des Blatts. Gefahrlos ist nur derselbe Inhalt mit dem Schlüssel,
// der noch gilt. Einmal je Blatt und Eingabe ein Hinweis, danach geht sie hinaus.
function needsWarning(current: FormSheet, input: string, ctx: SaveContext): boolean {
  const unclear = ctx.unclearCreate();
  return (
    current.base === null &&
    unclear !== null &&
    current.warnedInput !== input &&
    (unclear !== input || ctx.heldInput('create') !== input)
  );
}

// Nach dem Neuladen der Karte nur, wenn dasselbe Blatt offen ist und der Fokus noch dort steht, wohin die Ablehnung
// ihn gesetzt hat (oder ihr Ziel verschwunden ist): Wer inzwischen weitertippt, behält den Fokus.
function focusStayed(keys: readonly string[], before: Element | null): boolean {
  const active = document.activeElement;
  if (active === null || active === document.body || active === before) return true;
  const key = active.getAttribute('data-focus-key');
  return key !== null && keys.includes(key);
}

export function offerSaver(ctx: SaveContext) {
  const { sheets, announce, requestFocus } = ctx;

  // Erfolg erst melden, wenn die neu geladene Liste ihn zeigt. Der Schlüssel gilt danach nicht mehr: Derselbe Inhalt
  // später ist eine neue Absicht.
  const closeSaved = async (current: FormSheet, offerId: string, text: string) => {
    const reloaded = await ctx.reload();
    if (!ctx.isMounted()) return;
    ctx.releaseKey(current.base === null ? 'create' : 'update');
    if (!(await confirmSaved(ctx, current, offerId, reloaded))) return;
    sheets.drop(current.token);
    announce(text, true);
    const listed =
      reloaded.kind === 'ok' && reloaded.data.offers.some((offer) => offer.id === offerId);
    requestFocus(listed ? editKey(offerId) : LIST_KEY);
  };

  // Nach dem Neuladen der Karte steht ein Ziel vielleicht nicht mehr da (etwa eine entfernte Größe): dann ein anderes.
  const refocusAfterMenu = async (
    action: Extract<SaveAction, { readonly kind: 'errors' }>,
    current: FormSheet,
    before: Element | null,
  ) => {
    const fresh = await ctx.loadMenu();
    if (!ctx.isMounted() || sheets.openToken() !== current.token) return;
    if (!focusStayed(action.focus, before)) return;
    const field = action.field === null ? [] : [fieldFocus(action.field, current.form, fresh)];
    requestFocus([...action.focus, ...field, KEYS.formError, KEYS.title]);
  };

  const apply = async (action: SaveAction, current: FormSheet) => {
    switch (action.kind) {
      case 'session_expired':
        ctx.onSessionExpired();
        return;
      case 'realign': {
        const { unchanged } = action;
        if (current.base === null) return;
        await realignSheet(
          ctx,
          current,
          current.base,
          action.cause,
          unchanged === null ? null : () => apply(unchanged, current),
        );
        return;
      }
      case 'errors': {
        const before = document.activeElement;
        sheets.update(current.token, (s) => ({ ...s, form: { ...s.form, errors: action.errors } }));
        requestFocus(action.focus);
        if (action.say !== null) announce(action.say);
        if (action.reloadMenu) void refocusAfterMenu(action, current, before);
        void ctx.reload();
        return;
      }
      case 'saved': {
        const name = cleanName(current.form.name);
        const done = current.base === null ? 'angelegt' : 'gespeichert';
        await closeSaved(
          current,
          action.offerId,
          action.changed ? `${name} ${done}. ${SAVED_RULE}` : 'Nichts geändert.',
        );
      }
    }
  };

  const resultContext = (current: FormSheet): ResultContext => ({
    form: current.form,
    focusOf: (key) => fieldFocus(key, current.form, ctx.menu),
    labelOf: ctx.labelOf,
    knownLabelOf: ctx.knownLabelOf,
  });

  // Ein unklarer Ausgang beim Anlegen bleibt gemerkt, bis eine sichere Antwort auf genau diese Eingabe kommt; eine
  // sichere Antwort auf eine andere Eingabe sagt nichts darüber, ob das erste Angebot angelegt ist.
  const noteCreate = (current: FormSheet, input: string, outcome: SaveOutcome) => {
    if (current.base !== null || outcome.status === 'in_progress') return;
    if (outcome.status === 'unclear') ctx.setUnclearCreate(input);
    else if (PROVES_OUTCOME.includes(outcome.status) && ctx.unclearCreate() === input) {
      ctx.setUnclearCreate(null);
    }
  };

  // `why`: gesperrt mit Grund (offline, läuft schon, nichts geändert, Karte fehlt); ein Tipp sagt ihn an.
  return async (why: string | null) => {
    const current = ctx.sheet;
    if (current?.kind !== 'form') return;
    if (why !== null) {
      announce(why);
      return;
    }
    const checked = validate(current.form, ctx.menu, current.base, ctx.labelOf);
    if (checked.focus !== null) {
      sheets.update(current.token, (s) => ({ ...s, form: { ...s.form, errors: checked.errors } }));
      requestFocus(checked.focus);
      if (checked.say !== null) announce(checked.say);
      return;
    }
    const intent = intentOf(current, ctx);
    if (intent === null) return;
    if (needsWarning(current, intent.input, ctx)) {
      sheets.update(current.token, (s) => ({
        ...s,
        notice: CHANGED_AFTER_UNCLEAR,
        warnedInput: intent.input,
      }));
      requestFocus(KEYS.notice);
      return;
    }
    await ctx.exclusive(async () => {
      sheets.update(current.token, (s) => (s.notice === null ? s : { ...s, notice: null }));
      const outcome = await intent.send(() => announce(WAITING));
      noteCreate(current, intent.input, outcome);
      if (!ctx.isMounted()) return;
      await apply(actionOf(outcome, resultContext(current)), current);
    });
  };
}
