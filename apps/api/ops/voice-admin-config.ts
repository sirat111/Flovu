import {
  parseVoiceAdminEnv,
  RETELL_ADMIN_API_KEY_ENV,
  type VoiceAdminConfig,
} from '../src/voice-env.js';

type Env = Readonly<Record<string, string | undefined>>;

// Zugang zur Verwaltung bei Retell für `voice:sync-agent` und `voice:publish-agent`. Ohne Schlüssel oder Rechnernamen
// läuft keiner der Befehle; die Meldung nennt nur die Variable, nie einen Wert.
export function voiceAdminConfigOf(
  env: Env,
):
  | { readonly ok: true; readonly config: VoiceAdminConfig }
  | { readonly ok: false; readonly message: string } {
  let config: VoiceAdminConfig | undefined;
  try {
    config = parseVoiceAdminEnv(env);
  } catch (error) {
    // Die Meldungen von `parseVoiceAdminEnv` nennen nur Namen von Variablen.
    if (error instanceof Error) return { ok: false, message: `Abbruch: ${error.message}` };
    throw error;
  }
  if (config !== undefined) return { ok: true, config };
  // Ein Schlüssel ohne Rechnernamen wirft schon oben; ohne Ergebnis fehlt also der Schlüssel.
  return {
    ok: false,
    message: `Abbruch: ${RETELL_ADMIN_API_KEY_ENV} fehlt — ohne Verwaltungs-Schlüssel ruft der Befehl Retell nicht.`,
  };
}
