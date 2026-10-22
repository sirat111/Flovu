import type { LoadFailureKind } from '../orders/OverviewNotes';

// Ein gescheiterter Abruf der Seite „Heute“ als eine der drei Fehlerarten. `bad_request` kann die
// Annahme nicht beheben; für sie ist es ein Fehler wie jeder andere.
export function toLoadFailure(
  status: 'network' | 'timeout' | 'error' | 'bad_request',
): LoadFailureKind {
  return status === 'network' || status === 'timeout' ? status : 'error';
}
