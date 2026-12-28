import { SiteHostSchema, type SiteHost } from '@fluvo/schemas/site';

// Aus der rohen `Host`-Kopfzeile der Browser-Anfrage wird der Rechnername des Auftritts (ADR 0078 Punkt 2). Nie aus
// `X-Forwarded-Host`, Cookie oder Parameter: Das Restaurant folgt allein aus der Adresse, die der Gast aufgerufen hat.
// Erst wird ein Port abgetrennt (dieselbe Strenge wie `hostNameOf` der API), dann prüft `SiteHostSchema` den Namen.

// Rechnername (253) plus Doppelpunkt und höchstens fünf Ziffern; Längeres erreicht das Muster gar nicht.
const MAX_HEADER_LENGTH = 253 + 1 + 5;
const NAME_WITH_OPTIONAL_PORT = /^([^:@[\]\s]+)(?::\d{1,5})?$/;

export function siteHostFromHeader(header: string | null | undefined): SiteHost | null {
  if (header === null || header === undefined || header.length > MAX_HEADER_LENGTH) return null;
  const name = NAME_WITH_OPTIONAL_PORT.exec(header)?.[1];
  if (name === undefined) return null;
  const parsed = SiteHostSchema.safeParse(name);
  return parsed.success ? parsed.data : null;
}
