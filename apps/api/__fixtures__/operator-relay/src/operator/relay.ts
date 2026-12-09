// Gegenprobe-Fixture: ein Betreiber-Ort (zählt in .dependency-cruiser.cjs nur für die Regel-Tests als solcher),
// der den Betreiber-Zugang benutzen darf und ihn an `../routes/orders.ts` weiterreicht.
import { withOperator } from '@fluvo/db/operator';

export const relayed = withOperator;
