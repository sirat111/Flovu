import type { ConnectVariant } from '../app-state';

// Was der Start oder das Laden nach der Anmeldung sagt, wenn keine Antwort kommt und keine Störung bekannt ist.
export const CONNECT_TEXT: Record<
  ConnectVariant,
  { readonly title: string; readonly detail: string }
> = {
  network: {
    title: 'Keine Verbindung.',
    detail: 'Sobald wieder Internet da ist, erneut versuchen.',
  },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Bitte erneut versuchen.',
  },
  error: { title: 'Etwas ist schiefgelaufen.', detail: 'Bitte erneut versuchen.' },
};
