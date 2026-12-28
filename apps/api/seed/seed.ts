import { randomBytes, randomUUID } from 'node:crypto';
import { assertLocalTestDatabase } from '@fluvo/db/testing/assert-local-db';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm seed`: setzt die lokale Entwicklungs-DB zurueck und legt die Vorfuehr-Testdaten an
// (ADR 0035 Punkt 7). Destruktiv — darum nur auf lokaler Entwicklungs-/Test-DB. Die Ausgabe geht auf
// stdout, nie in den Server-Logger; Geraete-Token und Einrichtungs-Link stehen hier genau einmal im Klartext. Mit `--closed`
// (`pnpm seed:closed`) hat das Restaurant danach geschlossen, mit `--callbacks` warten Rueckruf-Zettel der Telefon-KI.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

assertLocalTestDatabase(process.env);
// Alles Weitere erst nach dem Schutz laden, damit er vor der Anwendung greift.
const { closeQuietly, connectOrFail, newMigratorClient, resetDatabase } =
  await import('@fluvo/db/testing');
const { DEMO_SITE_HOSTS, runSeed } = await import('./run-seed.js');

const closedNow = process.argv.includes('--closed');
const printer = process.argv.includes('--printer');
const callbacks = process.argv.includes('--callbacks');
const migrator = await connectOrFail(newMigratorClient());
try {
  await resetDatabase(migrator);
  const summary = await runSeed(
    migrator,
    {
      now: () => new Date(),
      newId: () => randomUUID(),
      randomBytes: (size) => randomBytes(size),
    },
    { earlierDayOrder: true, closedNow, printer, callbacks, siteHosts: DEMO_SITE_HOSTS },
  );

  const statuses = Object.entries(summary.orderCountByStatus)
    .map(([status, count]) => `${status} ${count}`)
    .join(', ');
  print('Testdaten angelegt (alles erfunden):');
  print(`  Restaurant      Pizzeria Vorführung (erfunden), Geschäftstag ${summary.businessDate}`);
  print(
    `  Karte           ${summary.menuItemCount} Artikel mit Nummern, Größen und Extras (einer „aus“)`,
  );
  print(
    `  Liefergebiet    ${summary.streetCount} Straßen, ${closedNow ? 'gerade geschlossen' : 'täglich geöffnet'}`,
  );
  const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
  for (const zone of summary.deliveryZones) {
    print(
      `    ${zone.name.padEnd(28)} PLZ ${zone.postalCode}, Gebühr ${euro(zone.deliveryFeeCents)}, Mindestwert ${euro(zone.minOrderCents)}`,
    );
  }
  print('  Mitnehmen       Name erwartet (nur Hinweis, sperrt nicht)');
  print(`  Website         Beispiel-Auftritte unter ${DEMO_SITE_HOSTS.join(' und ')} (apps/site)`);
  print(`  Bestellungen    ${statuses}`);
  print('  Personen (PIN):');
  for (const person of summary.staff) {
    print(`    ${person.displayName.padEnd(28)} ${person.role.padEnd(8)} PIN ${person.pin}`);
  }
  print(
    '  Gerät           ein Annahme-Tablet. Geräte-Token (nur jetzt sichtbar, gespeichert ist der Hash):',
  );
  print(`    ${summary.deviceToken}`);
  if (callbacks) print('  Rückrufe        drei offen, einer erledigt (Abschnitt „Zurückrufen“)');
  if (printer)
    print('  Drucker         angemeldet, ohne Gerät: Druckaufträge warten, es druckt nichts');
  print(
    '  Einrichtungs-Link  einmalig, gilt 7 Tage, an die Adresse des Servers anhängen. Setzt die PIN des Inhabers neu:',
  );
  print(`    ${summary.invitationLink}`);
} finally {
  await closeQuietly(migrator);
}
// Der Laufzeit-Pool aus `withTenant` haelt sonst Verbindungen offen und der Prozess endete nicht.
process.exit(0);
