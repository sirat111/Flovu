import type { FastifyPluginAsync } from 'fastify';

export interface OperatorAreaOptions {
  // Die Uhr der Wege, von aussen hereingereicht.
  readonly now: () => Date;
}

// Ein Bereich des Betreiber-Teils (Kunden, Abrechnung, ...), nicht zu verwechseln mit dem
// Betriebsbereich `OperatorArea` aus `env.ts`: ein Fastify-Plugin mit seinen Wegen, in eigener Datei.
// Er prueft die Sitzung nicht selbst; das Konto der Anfrage liefert `operatorSessionOf`. Der Typ liegt hier statt in
// `routes.ts`, damit die Bereiche die Wege-Datei nicht importieren, die sie einhaengt.
export type OperatorAreaPlugin = FastifyPluginAsync<OperatorAreaOptions>;
