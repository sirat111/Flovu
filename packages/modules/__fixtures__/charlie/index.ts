// ERLAUBT: ein Modul importiert den Kern. Kein Verstoss gegen `no-cross-module`.
import { businessDateFor } from '@fluvo/core';

export const charlieValue = `charlie uses ${businessDateFor.name}`;
