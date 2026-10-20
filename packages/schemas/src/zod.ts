// Dieselbe Zod-Instanz, die die Schemas bauen — als eigener Einstieg OHNE die Schemas selbst zu laden.
// So kann ein Konsument globale Einstellungen (z. B. `z.config({ jitless: true })` fuer strenge CSP,
// ADR 0035) setzen, BEVOR irgendein Schema gebaut wird (das Bauen greift auf `allowsEval` zu). Wuerde
// man `z` aus dem Index importieren, liefe zuerst der gesamte Schema-Aufbau.
export { z } from 'zod';
