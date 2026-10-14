import { z } from 'zod';

// Der Schluessel ist eine technische Kennung (Anruf-ID, Geraete-ID + Zaehler), nie Rufnummer oder
// Freitext. Er landet im Unique-Index und im Ereignis-Umfeld, muss also personenfrei bleiben; der enge
// Zeichensatz erzwingt das (ein `+` oder Leerzeichen wird abgelehnt). Die Laenge begrenzt den Index
// gegen Aufblaehung.
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;

export const IdempotencyKeySchema = z
  .string()
  .min(1)
  .max(MAX_IDEMPOTENCY_KEY_LENGTH)
  .regex(IDEMPOTENCY_KEY_PATTERN);
