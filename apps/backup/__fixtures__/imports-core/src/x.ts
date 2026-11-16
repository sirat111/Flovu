// Absichtlich verboten (Gegenprobe für backup-import-rules.test.ts): Der Sicherungs-Container
// importiert keine Repo-Pakete — @fluvo/core zöge den Kern und den DB-Zugang des Programms herein
// (ADR 0062 D4). Die Regel `backup-allowed-deps` muss diesen Import melden.
import { businessDateFor } from '@fluvo/core';

export const probe = businessDateFor;
