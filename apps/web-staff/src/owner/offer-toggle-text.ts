import type { OwnerOffer } from '@fluvo/schemas';
import type { OfferCommandOutcome } from '../api/owner-offers';

// Was zum Schalten gebraucht wird: ein Tagespreis oder eine Kombi.
export type Toggleable = Pick<OwnerOffer, 'id' | 'name' | 'active'>;

// Was die Seite „Angebote“ nach dem Schalten sagt und wo es steht. Drei Lagen nach dem Neuladen: frisch und das Angebot
// steht in der Liste; frisch, aber das Angebot fehlt (an einem anderen Gerät entfernt oder jetzt nicht lesbar); oder das
// Neuladen ist gescheitert und die Seite zeigt noch den alten Stand.

export const PAGE_TITLE_KEY = 'page-title';
export const LIST_KEY = 'offers-list';

export function toggleKey(offerId: string): string {
  return `toggle-${offerId}`;
}

export type Answered = Exclude<OfferCommandOutcome, { readonly status: 'session_expired' }>;
type Rejected = Exclude<Answered, { readonly status: 'ok' | 'not_found' }>;

export type AfterReload = 'fresh' | 'gone' | 'stale';

export interface ToggleResult {
  readonly text: string;
  // Wo der Text als bleibender Hinweis steht; `null`: Erfolg, nur als Meldung unten.
  readonly at: 'card' | 'page' | null;
  readonly focus?: string;
  // Nur bei `stale`: Was an seiner Stelle steht, sobald der Stand frisch geladen ist (`null`: nichts mehr).
  readonly whenFresh?: string | null;
}

const GONE = 'In der neu geladenen Liste steht es nicht mehr.';
const STILL_OLD = 'Der neue Stand ließ sich nicht laden: Die Karte zeigt noch den alten.';

function rejectedText(outcome: Rejected, after: AfterReload): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal versuchen.`;
    case 'invalid':
      return after === 'fresh'
        ? 'Das ließ sich so nicht schalten. Der Stand ist neu geladen.'
        : 'Das ließ sich so nicht schalten.';
    case 'unclear':
      // Nicht „noch einmal schalten“: Ist es angekommen, schaltete ein zweiter Tipp zurück.
      if (after === 'gone') return 'Keine sichere Antwort.';
      return after === 'fresh'
        ? 'Keine sichere Antwort. Der Stand ist neu geladen — bitte prüfen, ob das Angebot an oder aus ist.'
        : 'Keine sichere Antwort, und der Stand ließ sich nicht neu laden. Bitte erneut laden und prüfen, ob das Angebot an oder aus ist.';
  }
}

// Erfolg: „ist jetzt aus“ nur, wenn der Server etwas geändert hat; war es schon so, gilt auch nichts Neues ab der
// nächsten Bestellung.
function doneText(offer: Toggleable, active: boolean, changed: boolean): string {
  const word = active ? 'an' : 'aus';
  return changed ? `${offer.name} ist jetzt ${word}.` : `${offer.name} war schon ${word}.`;
}

function okResult(
  offer: Toggleable,
  active: boolean,
  changed: boolean,
  after: AfterReload,
): ToggleResult {
  const done = doneText(offer, active, changed);
  switch (after) {
    case 'fresh':
      return {
        text: changed ? `${done} Gilt ab der nächsten Bestellung.` : done,
        at: null,
        focus: toggleKey(offer.id),
      };
    case 'gone':
      return { text: `${done} ${GONE}`, at: 'page', focus: PAGE_TITLE_KEY };
    case 'stale':
      return { text: `${done} ${STILL_OLD}`, at: 'card', whenFresh: null };
  }
}

export function resultOf(
  offer: Toggleable,
  active: boolean,
  outcome: Answered,
  after: AfterReload,
): ToggleResult {
  switch (outcome.status) {
    case 'ok':
      return okResult(offer, active, outcome.changed, after);
    case 'not_found':
      // Mit dem neuen Stand verschwindet der Knopf mit der Karte; der Fokus geht auf ein Ziel, das bleibt.
      return after === 'stale'
        ? { text: 'Dieses Angebot gibt es nicht mehr.', at: 'page' }
        : {
            text: 'Dieses Angebot gibt es nicht mehr. Die Liste ist neu geladen.',
            at: 'page',
            focus: PAGE_TITLE_KEY,
          };
    default:
      if (after === 'gone') {
        return {
          text: `${offer.name}: ${rejectedText(outcome, after)} ${GONE}`,
          at: 'page',
          focus: PAGE_TITLE_KEY,
        };
      }
      return {
        text: rejectedText(outcome, after),
        at: 'card',
        ...(after === 'stale' ? { whenFresh: rejectedText(outcome, 'fresh') } : {}),
      };
  }
}
