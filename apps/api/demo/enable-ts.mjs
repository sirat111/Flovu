// Registriert den Resolver-Hook (ts-extension-resolver.mjs) vor dem Laden eines Einstiegs aus den
// TypeScript-Quellen: Server (`pnpm serve` und das Image, siehe Dockerfile), Betreiber-Skripte, Vorführung.
// Aufruf über `node --import ./apps/api/demo/enable-ts.mjs …`.
import { register } from 'node:module';

register('./ts-extension-resolver.mjs', import.meta.url);
