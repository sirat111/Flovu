// Hat der Wächter den Ruf gezählt? Healthchecks.io antwortet auch dann mit 200, wenn es den Eintrag nicht (mehr) gibt
// („OK (not found)“) oder zu viele Rufe kamen („OK (rate limited)“); nur der Text verrät es (ADR 0060, Nachtrag
// 2026-12-24). Hier zählt allein die echte Bestätigung. Das ist strenger als im Server
// (apps/api/src/error-report/send.ts): Dort löste ein Irrtum einen Fehlalarm aus, hier kostet er nur eine Zeile im
// Protokoll. Eigene Umsetzung, weil der Sicherungs-Container kein Repo-Paket lädt (ADR 0062 D4).

const COUNTED_ANSWER = 'OK';
// So lang ist die Bestätigung nie; der Rest einer längeren Antwort wird verworfen.
const MAX_ANSWER_BYTES = 64;

// Der Text der Antwort; `undefined`, wenn er länger ist als jede Bestätigung.
async function shortText(body: ReadableStream<Uint8Array>): Promise<string | undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const chunk = await reader.read();
    // decode() ohne Daten: Ein angefangenes Zeichen am Ende zählt mit und macht aus „OK“ etwas anderes.
    if (chunk.done) return text + decoder.decode();
    bytes += chunk.value.length;
    if (bytes > MAX_ANSWER_BYTES) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  // Damit die Verbindung frei wird; die zu lange Antwort zählt ohnehin nicht.
  await reader.cancel().catch(() => undefined);
  return undefined;
}

export type WatcherAnswer = 'counted' | 'not_counted' | 'rejected';

/** Weist zurück, wenn die Antwort abreißt. Ihr Text verlässt diese Funktion nie: Er könnte die Adresse nennen. */
export async function watcherAnswer(response: Response): Promise<WatcherAnswer> {
  if (!response.ok) {
    // Damit die Verbindung frei wird; das Ergebnis steht mit dem Status fest.
    await response.body?.cancel().catch(() => undefined);
    return 'rejected';
  }
  const text = response.body === null ? undefined : await shortText(response.body);
  return text?.trim() === COUNTED_ANSWER ? 'counted' : 'not_counted';
}
