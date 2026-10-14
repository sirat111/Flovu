import type { MailProvider } from '@fluvo/schemas';

// Null-Adapter des `MailProvider`-Ports (AP-027, Plan B4; ADR 0026 Teilentscheidung 2, Regel 10). Im
// Piloten wird der Einladungs-Link MANUELL verschickt: die Route gibt ihn genau einmal zurueck, der
// Betreiber schickt ihn. Dieser Adapter verschickt nichts und protokolliert nichts — der Link ist das
// Geheimnis (Regel 8). Ein echter EU-Mail-Dienst waere ein neuer Unterauftragsverarbeiter (Rueckfrage,
// Q-Eintrag) und ersetzt spaeter nur diesen Adapter, nicht die Route.
export const nullMailProvider: MailProvider = {
  async sendInvitation() {
    // Nichts verschickt — der Betreiber gibt den Link selbst weiter (`delivery: 'manual'` in der Antwort).
    return 'manual';
  },
};
