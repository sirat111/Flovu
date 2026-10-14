import { z } from 'zod';

// Idempotenz-Schluessel der schreibenden Kern-Befehle (createOrder, advanceOrder, cancelOrder,
// amendOrder, recordReprintDecision) — eine Definition je Datenform. Der Schluessel ist eine
// technische Kennung (Anruf-ID, Geraete-ID + Zaehler), nie Rufnummer oder Freitext: Der enge
// Zeichensatz macht das unmoeglich (ein `+` oder Leerzeichen wird abgelehnt) — er landet im
// Unique-Index und im Ereignis-Umfeld, muss also personenfrei bleiben (security.md). Die Laenge
// begrenzt den Index gegen Aufblaehung durch die KI oder einen fehlerhaften Aufrufer (Pruefrunde 1).
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;

export const IdempotencyKeySchema = z
  .string()
  .min(1)
  .max(MAX_IDEMPOTENCY_KEY_LENGTH)
  .regex(IDEMPOTENCY_KEY_PATTERN);
