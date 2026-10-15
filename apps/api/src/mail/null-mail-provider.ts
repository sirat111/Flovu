import type { MailProvider } from '@fluvo/schemas';

// Null-Adapter (ADR 0026): der Einladungs-Link wird manuell weitergegeben. Er verschickt und
// protokolliert nichts, weil der Link selbst das Geheimnis ist. Ein echter Mail-Dienst ersetzt spaeter
// nur diesen Adapter.
export const nullMailProvider: MailProvider = {
  async sendInvitation() {
    return 'manual';
  },
};
