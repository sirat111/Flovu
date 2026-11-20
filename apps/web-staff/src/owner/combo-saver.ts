import type { CreateComboOutcome, OwnerOffersApi } from '../api/owner-offers';
import { checkCombo, COMBO_KEYS, comboEditKey } from './combo-check';
import {
  comboPatchOf,
  createComboBodyOf,
  isComboDirty,
  realignCombo,
  type ComboForm,
} from './combo-form';
import { comboRejectionAction } from './combo-save-result';
import {
  COMBO_CHANGED_AFTER_UNCLEAR,
  NOT_LISTED,
  REALIGN_KEY,
  UNCLEAR_KEY,
  type ComboEditingInputs,
  type ComboSheet,
} from './combo-sheet-state';
import { COMBO_SAVED_RULE } from './combo-text';
import type { OwnerCombo } from '@fluvo/schemas';
import { cleanName } from './offer-form';
import { KEYS, WAITING } from './offer-sheet-text';
import type { useOfferSend } from './use-offer-send';

// Speichern und Entfernen im Blatt „Kombi“: prüfen, was fehlt; nach einem unklaren Anlegen eine geänderte Eingabe erst
// nach einem Hinweis senden; dann senden (eins zur Zeit) und die Antwort an genau diesem Blatt zeigen. Erfolg erst, wenn
// die neu geladene Liste ihn zeigt; nach einem unklaren Ändern richtet sich das Blatt am neuen Stand aus.

export interface ComboActionContext {
  readonly api: OwnerOffersApi;
  readonly inputs: () => ComboEditingInputs;
  readonly current: () => ComboSheet | null;
  readonly show: (next: ComboSheet) => void;
  readonly update: (token: number, change: (sheet: ComboSheet) => ComboSheet) => void;
  readonly drop: (token?: number) => void;
  // Die Kombi gibt es nicht mehr: Blatt zu, Hinweis in der Liste; `reload`: die Liste erst neu laden.
  readonly gone: (token: number, reload?: boolean) => Promise<void>;
  readonly send: ReturnType<typeof useOfferSend>;
  // Der Inhalt eines Anlegens, dessen Ausgang unklar blieb; gilt für die Seite, nicht nur für das Blatt.
  readonly unclearCreate: {
    readonly get: () => string | null;
    readonly set: (input: string | null) => void;
  };
  readonly exclusive: (run: () => Promise<void>) => Promise<void>;
  readonly mounted: () => boolean;
  readonly bareOf: (form: ComboForm) => (index: number) => boolean;
  readonly labelOf: (itemId: string) => string;
}

// Antworten, die zeigen, ob das Anlegen geschehen ist. Drossel, Anmeldung und Recht prüft die Route vorher; sie sagen
// darüber nichts.
const PROVES_OUTCOME: readonly CreateComboOutcome['status'][] = [
  'ok',
  'conflict',
  'not_found',
  'invalid',
  'key_reused',
];

// Wie Anlegen und Ändern ausgingen; `changed` sagt der Server nur beim Ändern, Anlegen ändert immer.
type SendOutcome =
  | { readonly status: 'ok'; readonly offerId: string; readonly changed: boolean }
  | Exclude<CreateComboOutcome, { readonly status: 'ok' }>;

interface Intent {
  readonly input: string;
  readonly send: (onWait: () => void) => Promise<SendOutcome>;
}

function intentOf(ctx: ComboActionContext, current: ComboSheet): Intent | null {
  const { form, base } = current;
  const bare = ctx.bareOf(form);
  const { sendKeyed } = ctx.send;
  if (base === null) {
    const body = createComboBodyOf(form, bare);
    if (body === null) return null;
    const input = JSON.stringify(['create', body]);
    return {
      input,
      send: (onWait) =>
        sendKeyed(
          'create',
          input,
          async (key): Promise<SendOutcome> => {
            const outcome = await ctx.api.createCombo({ ...body, idempotency_key: key });
            return outcome.status === 'ok' ? { ...outcome, changed: true } : outcome;
          },
          onWait,
        ),
    };
  }
  const patch = comboPatchOf(form, base, bare);
  const input = JSON.stringify([base.id, patch]);
  return {
    input,
    send: (onWait) =>
      sendKeyed(
        'update',
        input,
        async (key): Promise<SendOutcome> => {
          const outcome = await ctx.api.updateCombo(base.id, { ...patch, idempotency_key: key });
          return outcome.status === 'ok'
            ? { status: 'ok', offerId: base.id, changed: outcome.changed }
            : outcome;
        },
        onWait,
      ),
  };
}

// Nach einem unklaren Anlegen gibt es die Kombi vielleicht schon: Eine geänderte Eingabe legte sonst still eine zweite
// an. Gefahrlos ist nur derselbe Inhalt mit dem Schlüssel, der noch gilt; einmal je Eingabe ein Hinweis.
function needsWarning(ctx: ComboActionContext, current: ComboSheet, input: string): boolean {
  const unclear = ctx.unclearCreate.get();
  return (
    current.base === null &&
    unclear !== null &&
    current.warnedInput !== input &&
    (unclear !== input || ctx.send.heldInput('create') !== input)
  );
}

export function comboSaver(ctx: ComboActionContext) {
  const announce = (text: string, toast?: boolean) => ctx.inputs().announce(text, toast);
  const focus = (key: string | readonly string[]) => ctx.inputs().requestFocus(key);

  const realign = (current: ComboSheet, before: OwnerCombo, fresh: OwnerCombo) => {
    ctx.update(current.token, (s) => ({
      ...s,
      base: fresh,
      form: realignCombo(s.form, before, fresh),
      realign: true,
    }));
    focus(REALIGN_KEY);
  };

  // Steht die Kombi nicht in der neu geladenen Liste: Ist sie nur nicht lesbar, ist sie gespeichert, und ein erneutes
  // Speichern legte nichts Besseres an; beim Ändern ist sie sonst weg; beim Anlegen fehlt sie.
  const notListed = async (current: ComboSheet, unreadable: boolean, name: string) => {
    if (unreadable) {
      ctx.drop(current.token);
      const done = current.base === null ? 'angelegt' : 'gespeichert';
      announce(`${name} ${done}, lässt sich aber nicht lesen. Bitte beim Betreiber melden.`);
      focus(COMBO_KEYS.list);
      return;
    }
    if (current.base !== null) {
      await ctx.gone(current.token, false);
      return;
    }
    ctx.update(current.token, (s) => ({
      ...s,
      form: { ...s.form, top: { kind: 'text', text: NOT_LISTED } },
    }));
    focus(COMBO_KEYS.top);
  };

  // Erfolg erst melden, wenn die neu geladene Liste ihn zeigt; scheitert das Neuladen, gilt die Antwort des Servers.
  const closeSaved = async (
    current: ComboSheet,
    offerId: string,
    sent: ComboForm,
    changed: boolean,
  ) => {
    const reloaded = await ctx.inputs().reload();
    if (!ctx.mounted()) return;
    ctx.send.release(current.base === null ? 'create' : 'update');
    const name = cleanName(sent.head.name);
    const listed =
      reloaded.kind === 'ok' ? reloaded.data.combos.find((combo) => combo.id === offerId) : null;
    if (listed === undefined && reloaded.kind === 'ok') {
      await notListed(current, reloaded.data.unreadable.includes(offerId), name);
      return;
    }
    // Eine Wiederholung unter altem Schlüssel meldet Erfolg, ohne zu schreiben: verglichen wird mit der Liste.
    if (listed != null && current.base !== null && isComboDirty(sent, listed, ctx.bareOf(sent))) {
      realign(current, current.base, listed);
      return;
    }
    ctx.drop(current.token);
    const done = current.base === null ? 'angelegt' : 'gespeichert';
    announce(changed ? `${name} ${done}. ${COMBO_SAVED_RULE}` : 'Nichts geändert.', true);
    focus(listed == null ? COMBO_KEYS.list : comboEditKey(offerId));
  };

  const unclearUpdate = async (current: ComboSheet, base: OwnerCombo, sent: ComboForm) => {
    const reloaded = await ctx.inputs().reload();
    if (!ctx.mounted()) return;
    if (reloaded.kind !== 'ok') {
      ctx.update(current.token, (s) => ({ ...s, realign: true }));
      focus(REALIGN_KEY);
      return;
    }
    const fresh = reloaded.data.combos.find((combo) => combo.id === base.id);
    if (fresh === undefined) {
      await ctx.gone(current.token);
      return;
    }
    if (!isComboDirty(sent, fresh, ctx.bareOf(sent))) {
      await closeSaved(current, base.id, sent, true);
      return;
    }
    realign(current, base, fresh);
  };

  const answer = async (
    current: ComboSheet,
    sent: ComboForm,
    outcome: Exclude<SendOutcome, { readonly status: 'ok' }>,
  ) => {
    const action = comboRejectionAction(ctx.current()?.form ?? sent, outcome);
    switch (action.kind) {
      case 'session_expired':
        ctx.inputs().onSessionExpired();
        return;
      case 'gone':
        await ctx.gone(current.token);
        return;
      case 'unclear':
        if (current.base !== null) {
          await unclearUpdate(current, current.base, sent);
          return;
        }
        ctx.update(current.token, (s) => ({ ...s, unclear: true, warnedInput: null }));
        focus(UNCLEAR_KEY);
        void ctx.inputs().reload();
        return;
      case 'errors':
        ctx.update(current.token, (s) => ({ ...s, form: action.form }));
        focus(action.focus);
        if (action.say !== null) announce(action.say);
        if (action.reloadMenu) void ctx.inputs().loadMenu();
        void ctx.inputs().reload();
    }
  };

  // Ein unklarer Ausgang beim Anlegen bleibt gemerkt, bis eine sichere Antwort auf genau diese Eingabe kommt.
  const noteCreate = (current: ComboSheet, input: string, outcome: SendOutcome) => {
    if (current.base !== null || outcome.status === 'in_progress') return;
    if (outcome.status === 'unclear') ctx.unclearCreate.set(input);
    else if (PROVES_OUTCOME.includes(outcome.status) && ctx.unclearCreate.get() === input) {
      ctx.unclearCreate.set(null);
    }
  };

  return async (why: string | null) => {
    const current = ctx.current();
    if (current === null) return;
    if (why !== null) {
      announce(why);
      return;
    }
    const { menu, toppings } = ctx.inputs();
    const checked = checkCombo(current.form, menu, (p) => toppings.stateOf(p.pick), ctx.labelOf);
    if (checked.first !== null) {
      ctx.show({ ...current, form: checked.form });
      focus(checked.first.focus);
      if (checked.say !== null) announce(checked.say);
      return;
    }
    const intent = intentOf(ctx, current);
    if (intent === null) return;
    if (needsWarning(ctx, current, intent.input)) {
      ctx.show({
        ...current,
        warnedInput: intent.input,
        form: { ...current.form, top: { kind: 'text', text: COMBO_CHANGED_AFTER_UNCLEAR } },
      });
      focus(COMBO_KEYS.top);
      return;
    }
    const sent = current.form;
    await ctx.exclusive(async () => {
      const outcome = await intent.send(() => announce(WAITING));
      noteCreate(current, intent.input, outcome);
      if (!ctx.mounted()) return;
      if (outcome.status === 'ok')
        await closeSaved(current, outcome.offerId, sent, outcome.changed);
      else await answer(current, sent, outcome);
    });
  };
}

function removeFailText(
  outcome: Awaited<ReturnType<OwnerOffersApi['archive']>>,
  reloaded: boolean,
): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal versuchen.`;
    case 'invalid':
      return 'Das ließ sich so nicht entfernen.';
    default:
      return reloaded
        ? 'Keine sichere Antwort vom Server. Die Liste ist neu geladen — bitte prüfen, ob die Kombi noch dasteht.'
        : 'Keine sichere Antwort vom Server, und die Liste ließ sich nicht neu laden. Bitte gleich noch einmal versuchen.';
  }
}

export function comboRemover(ctx: ComboActionContext) {
  return async (why: string | null) => {
    const current = ctx.current();
    const base = current?.base ?? null;
    if (current === null || base === null) return;
    const { announce, requestFocus } = ctx.inputs();
    if (why !== null) {
      announce(why);
      return;
    }
    await ctx.exclusive(async () => {
      const outcome = await ctx.api.archive(base.id);
      if (!ctx.mounted()) return;
      if (outcome.status === 'session_expired') {
        ctx.inputs().onSessionExpired();
        return;
      }
      if (outcome.status === 'not_found') {
        await ctx.gone(current.token);
        return;
      }
      if (outcome.status === 'ok') {
        // Ein noch gehaltener Schlüssel gehört womöglich zur eben entfernten Kombi.
        ctx.send.release('create');
        ctx.drop(current.token);
        announce(
          `${base.name} entfernt. Die Annahme bekommt sie ab der nächsten Bestellung nicht mehr vorgeschlagen.`,
          true,
        );
        await ctx.inputs().reload();
        if (ctx.mounted()) requestFocus(COMBO_KEYS.newCombo);
        return;
      }
      const reloaded = await ctx.inputs().reload();
      if (!ctx.mounted()) return;
      ctx.update(current.token, (s) => ({
        ...s,
        askError: removeFailText(outcome, reloaded.kind === 'ok'),
      }));
      requestFocus(KEYS.formError);
    });
  };
}
