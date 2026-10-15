// Registriert den Resolver-Hook (ts-extension-resolver.mjs) vor dem Laden des Demo-Skripts.
// Aufruf über `node --import ./apps/api/demo/enable-ts.mjs …` (siehe Skript `pnpm demo`).
import { register } from 'node:module';

register('./ts-extension-resolver.mjs', import.meta.url);
