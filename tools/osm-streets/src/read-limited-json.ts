// Liest eine HTTP-Antwort hoechstens bis `maxBytes` und parst sie als JSON (AP-034, Phase 5).
// Ohne Grenze wuerde `response.json()` alles in den Speicher holen, was ein fehlerhafter oder
// fremder Server schickt. Kaputtes JSON bleibt ein SyntaxError — der Aufrufer wiederholt das.

export type LimitedJsonResult =
  { readonly kind: 'ok'; readonly body: unknown } | { readonly kind: 'too-large' };

export async function readJsonWithLimit(
  response: Response,
  maxBytes: number,
): Promise<LimitedJsonResult> {
  // Angekuendigte Groesse zuerst: dann wird gar nicht erst gelesen.
  const announced = Number(response.headers.get('content-length'));
  if (Number.isFinite(announced) && announced > maxBytes) {
    await response.body?.cancel();
    return { kind: 'too-large' };
  }
  // Leere Antwort ist kaputtes JSON — wie bei response.json() ein SyntaxError.
  if (response.body === null) throw new SyntaxError('Antwort ohne Inhalt');

  // Content-Length kann fehlen oder falsch sein — darum beim Lesen mitzaehlen.
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { kind: 'too-large' };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // Erst am Ende dekodieren: so zerfallen Zeichen wie „ß" an Stueckgrenzen nicht.
  return { kind: 'ok', body: JSON.parse(new TextDecoder().decode(bytes)) };
}
