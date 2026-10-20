// Absichtlich verboten (Fixture fuer module-boundary.test.ts): Browser-Code unter src/ einer
// Oberflaechen-App darf keine Node-Builtins importieren — Regel `app-src-no-node-builtins`.
import { readFileSync } from 'node:fs';

export const probe = typeof readFileSync;
