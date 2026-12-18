// Feldnamen, bei denen der Hook post-edit-checks.mjs vor Personendaten in Logaufrufen warnt. Jeder Name hier
// muss auch die Bereinigung im Logger schwärzen (`isRedactedField` in apps/api/src/log-sanitize.ts), genau und
// mit Präfix (`customer_street`, `ownerPinHash`); das prüft test/pii-names.test.mjs. Nur `ip` und `floor`
// schwärzt der Logger allein als genauen Namen, weil er ohne Wortgrenze vergleicht (`skip`, `price_floor`). Allgemeine Namen wie `name`, `url` oder `message` schwärzt nur der Logger:
// im Code tragen sie fast nie Personendaten und brächten hier nur Fehlalarme.
export const PII_NAMES = [
  // Personendaten
  'phone', 'phone_number', 'phone_e164', 'phone_key', 'phone_display', 'phone_suffix', 'mobile',
  'mobile_number', 'tel', 'handy', 'handynummer', 'rufnummer', 'telefon', 'telefonnummer', 'caller',
  'caller_id', 'caller_number', 'from_number', 'to_number', 'user_number', 'customer_name', 'contact_name',
  'first_name', 'last_name', 'full_name', 'vorname', 'nachname', 'surname', 'given_name', 'family_name',
  'recipient', 'display_name', 'user_name', 'by_name', 'staff_name', 'driver_name', 'actor_name',
  'owner_name', 'employee_name', 'address', 'address_line1', 'address_line2',
  'adresse', 'street', 'street_line', 'street_name', 'strasse', 'house_number', 'hausnummer',
  'postal_code', 'postcode', 'postleitzahl', 'zip', 'zip_code', 'plz', 'city_district', 'floor', 'email',
  'ip', 'forwarded_for', 'company_name', 'tax_number', 'vat_id', 'contact_city', 'billing_city',
  'contact_country', 'billing_country',
  // Freitext und Gesprächsinhalte
  'note', 'comment', 'driver_hint', 'discrepancy_reason', 'draft', 'summary', 'quote_summary', 'transcript', 'transcript_object',
  'transcript_with_tool_calls', 'call_summary', 'call_analysis', 'custom_analysis_data',
  'dynamic_variables', 'transfer_destination', 'recording_url', 'contact_memory', 'say',
  // Anmeldedaten und Geheimnisse
  'token', 'token_hash', 'pin', 'pin_code', 'pin_hash', 'password', 'passwd', 'secret', 'secret_key',
  'api_key', 'private_key', 'credentials', 'otp', 'authorization', 'cookie',
  // Behälter mit fremdem Inhalt
  'body', 'payload', 'args', 'arguments', 'headers',
];
