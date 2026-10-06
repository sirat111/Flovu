// Registriert den Resolver-Hook (ts-extension-resolver.mjs) vor dem Laden des Demo-Skripts.
// Aufruf über `node --import ./packages/db/demo/enable-ts.mjs …` (siehe Skript demo:ap017).
import { register } from 'node:module';

register('./ts-extension-resolver.mjs', import.meta.url);
