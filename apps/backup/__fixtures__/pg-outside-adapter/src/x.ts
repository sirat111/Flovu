// Absichtlich verboten (Gegenprobe für backup-import-rules.test.ts): Im Sicherungs-Container darf
// `pg` nur unter src/database/ auftauchen; diese Datei liegt außerhalb und muss `no-direct-pg`
// verletzen. Der Node-Baustein daneben ist erlaubt: apps/backup ist keine Oberfläche im Browser,
// `app-src-no-node-builtins` darf hier nicht greifen.
import { spawn } from 'node:child_process';
import { Client } from 'pg';

export const probe = [spawn, Client];
