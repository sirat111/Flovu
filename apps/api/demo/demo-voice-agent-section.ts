import { withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedComboOffer,
  seedItem,
  seedMenu,
  seedOption,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import {
  agentSpecFingerprint,
  buildRetellSetup,
  checkRetellSetup,
  readAgentSpec,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import { RETELL_SETUP_RULES, type AgentSpec, type RetellSetupRule } from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';
import { demoVoiceFlow } from './demo-voice-flow-section.js';

// Abschnitt „Anrufmanager KI: Einrichtung aus der Speisekarte“ der Vorführung (ADR 0068): Aus der Karte eines
// Restaurants entsteht die vollständige Einrichtung bei Retell als Daten — Gesprächsablauf aus der Vorlage, dazu nur
// die Namen der Karte als Hörhilfe, nie Preise oder Verfügbarkeit. Die Prüfliste hakt jede Leitplanke einzeln ab. Ein
// umbenanntes oder entferntes Gericht ändert Hörhilfe und Fingerabdruck, „gerade nicht verfügbar“ ändert nichts, und
// ein zweites Restaurant bleibt unberührt. Danach Gänge durch den Gesprächsablauf von A im eigenen Prüfstand. Kein
// Aufruf bei Retell, kein Netz. Alles erfunden; der Server liegt unter `.invalid`.

const SERVER = 'https://flovu-demo.invalid';
const SHORT_FINGERPRINT = 12;

const RULE_LABELS: Readonly<Record<RetellSetupRule, string>> = {
  greeting: 'KI-Ansage wörtlich als erster Satz der KI',
  greeting_interruption: 'KI-Ansage nicht unterbrechbar',
  flex_mode: 'kein Flex Mode',
  privacy_notice: 'Datenschutz-Kurzhinweis leer oder freigegeben',
  privacy_answer: 'Antwort zum Datenschutz ist der freigegebene Text',
  transfer_mode: 'Durchstellen nur kalt per SIP REFER',
  handover_promise: 'kein Versprechen zu verbinden oder zurückzurufen, das der Ablauf nicht hält',
  data_storage: 'strengste Speicherstufe, kürzeste Frist',
  contact_memory: 'Kontaktgedächtnis und DNC-Erkennung aus',
  max_call_duration: 'Höchstdauer eines Anrufs',
  silence: 'Erinnerung und Ende bei Stille',
  turn_taking:
    'KI und Spracherkennung warten nur, wo der Gast bestellt; Anbieter der Spracherkennung fest',
  function_endpoint: 'ein Eingang für alle Funktionen, mit signiertem Anruf',
  function_unknown: 'nur Funktionen, die der Server beantwortet',
  function_timeout: 'Frist und Wiederholung je Funktion',
  guardrails: 'Schutzregeln an',
  webhook: 'nur das Ereignis „Anruf beendet“ an eine feste Adresse',
  transfer_number_scope: 'Durchstell-Nummer nur im Durchstell-Knoten und nur vom Server',
  boosted_keywords: 'Hörhilfe-Wörter in der Grenze, ohne Platzhalter',
  menu_names: 'Namen der Karte nur im Aufnahme-Knoten, ohne geschweifte Klammern',
  language: 'Deutsch',
  model: 'Sprachmodell der Vorlage',
  price_in_text: 'kein Betrag in einem Text der KI',
  variable_default: 'jede Variable mit Standardwert',
  test_value: 'kein Testwert des Studios',
  phone_number: 'keine Rufnummer in der Einrichtung',
  code_node: 'keine Code-Knoten',
  dangling_reference: 'Startknoten, Kanten und Werkzeuge zeigen eindeutig auf Vorhandenes',
  agent_name: 'Agent-Name ohne Restaurantnamen',
  order_after_yes: 'Bestellung erst nach dem Ja auf die Zusammenfassung',
  order_summary_after_quote: 'Zusammenfassung nur direkt nach einem gelungenen Angebot',
  order_read_in_full: 'große Bestellung in Teilen vollständig vorgelesen',
  way_out_honest: 'Kein Ende legt stumm auf, und keines nimmt den Gast mitten aus dem Gespräch',
  desired_time_refused: 'Wunschzeit mit festem Satz abgelehnt, solange es sie nicht gibt',
  order_args_fixed: 'Bestellung nur mit der festen Nummer des Angebots',
  order_outcome_honest: 'nach dem Anlegen nur freigegebene Sätze, dann Ende oder Übergabe',
  order_sentences_after_order: 'Sätze nach dem Anlegen nur hinter dem Anlegen',
  quote_variables_from_server: 'Nummer und Zusammenfassung des Angebots nur zusammen vom Server',
  order_variables_from_server: 'Ergebnis der Bestellung nur aus der Antwort des Servers',
  combo_hint_after_quote: 'Kombi-Hinweis nur direkt nach dem Server, wörtlich',
  combo_args_fixed: 'Kombi nur mit ihrer Kennung, Antwort auf den Hinweis fest eingesetzt',
  combo_answer_from_guest: 'Antwort auf den Kombi-Hinweis nur vom Gast, „ja“ oder „nein“',
  handover_ticket_first: 'vor jedem Durchstellen erst der Rückruf-Zettel, danach nie zurück',
  handover_callback_honest: 'Rückruf nur versprochen, wenn Zettel und Nummer da sind',
  handover_from_anywhere: 'zu einem Menschen von jeder Stelle, und immer, wenn es nicht weitergeht',
  handover_args_fixed:
    'auf dem Zettel nur fester Grund, Nummer und Bestellung, keine Notiz, keine Allergie',
};

async function seedShopA(migrator: Migrator): Promise<string> {
  const { id } = await seedTenant(migrator, { name: 'Pizzeria Hörprobe A (erfunden)' });
  const menu = await seedMenu(migrator, id);
  const pizza = await seedCategory(migrator, id, menu, { name: 'Pizza', sortOrder: 0 });
  const drinks = await seedCategory(migrator, id, menu, { name: 'Getränke', sortOrder: 1 });
  for (const [i, name] of ['Pizza Margherita', 'Pizza Salami', 'Pizza Tonno'].entries()) {
    const item = await seedItem(migrator, id, pizza, { name, sortOrder: i });
    await seedVariant(migrator, id, item, { name: 'klein', priceCents: 750 + i * 50 });
    await seedVariant(migrator, id, item, {
      name: 'groß',
      priceCents: 950 + i * 50,
      sortOrder: 1,
    });
    await seedOption(migrator, id, item, { name: 'Extra Käse' });
  }
  const pasta = await seedItem(migrator, id, pizza, { name: 'Nudeln Hausart', sortOrder: 3 });
  await seedVariant(migrator, id, pasta, { name: 'Standard', priceCents: 900 });
  const shape = await seedChoiceGroup(migrator, id, pasta, { name: 'Nudelsorte' });
  await seedChoice(migrator, id, { itemId: pasta, groupId: shape, name: 'Penne' });
  await seedChoice(migrator, id, {
    itemId: pasta,
    groupId: shape,
    name: 'Spaghetti',
    sortOrder: 1,
  });
  const lemonade = await seedItem(migrator, id, drinks, { name: 'Limonade' });
  await seedVariant(migrator, id, lemonade, { name: 'Standard', priceCents: 250 });
  await seedComboOffer(migrator, id, { name: 'Abend-Kombi' });
  return id;
}

async function seedShopB(migrator: Migrator): Promise<string> {
  const { id } = await seedTenant(migrator, { name: 'Imbiss Hörprobe B (erfunden)' });
  const menu = await seedMenu(migrator, id);
  const food = await seedCategory(migrator, id, menu, { name: 'Speisen' });
  const item = await seedItem(migrator, id, food, { name: 'Currywurst' });
  await seedVariant(migrator, id, item, { name: 'Standard', priceCents: 450 });
  return id;
}

const specOf = (tenantId: string): Promise<AgentSpec> =>
  withTenant(tenantId, (tx) =>
    readAgentSpec(tx, {
      role: 'order',
      templateVersion: RETELL_TEMPLATE_VERSION,
      serverBaseUrl: SERVER,
    }),
  );

const short = (fingerprint: string): string => `${fingerprint.slice(0, SHORT_FINGERPRINT)}…`;

async function change(
  migrator: Migrator,
  tenantId: string,
  statement: string,
  params: readonly unknown[],
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(statement, [...params]);
  });
}

export async function demoVoiceAgent(migrator: Migrator, ui: DemoUi): Promise<void> {
  const a = await seedShopA(migrator);
  const b = await seedShopB(migrator);
  ui.heading(
    50,
    'Anrufmanager KI: Einrichtung aus der Speisekarte',
    'Für jedes Restaurant baut flovu die Einrichtung der Telefon-KI aus einer festen Vorlage. Von der Karte gehen nur die Namen mit, damit die KI sie besser versteht — keine Preise, keine Verfügbarkeit. Was es kostet und ob es da ist, fragt die KI im Gespräch bei flovu ab. Eine Prüfliste hakt jede Regel einzeln ab.',
  );
  ui.print(
    '\n   Pizzeria Hörprobe A (erfunden): drei Pizzen klein/groß mit Extra Käse, Nudeln mit Wahl der Sorte,\n' +
      '   Limonade, eine Kombi. Imbiss Hörprobe B (erfunden): eine Currywurst.',
  );

  const specA = await specOf(a);
  const setup = buildRetellSetup(specA);
  const fingerprintA = agentSpecFingerprint(specA);
  const fingerprintB = agentSpecFingerprint(await specOf(b));
  const start = setup.flow.nodes.find((node) => node.id === setup.flow.start_node_id);
  const keywords = setup.agent.boosted_keywords;

  ui.print('\n   Die Einrichtung für A:');
  ui.print(`   Knoten im Gesprächsablauf: ${setup.flow.nodes.length}`);
  ui.print(`   KI-Ansage wörtlich: „${start?.instruction?.text ?? '(fehlt)'}“`);
  ui.print(
    `   Speicherstufe: ${setup.agent.data_storage_setting}, ${setup.agent.data_storage_retention_days} Tag`,
  );
  ui.print(`   Webhook-Ereignisse: ${setup.agent.webhook_events.join(', ')}`);
  ui.print(
    `   Hörhilfe-Wörter: ${keywords.length}, die ersten fünf: ${keywords.slice(0, 5).join(' · ')}`,
  );
  ui.print(`   Vorlagen-Version: ${specA.template_version}`);
  ui.print(`   Fingerabdruck: ${short(fingerprintA)}`);

  ui.print(`\n   Prüfliste (${RETELL_SETUP_RULES.length} Regeln):`);
  const findings = checkRetellSetup(setup);
  for (const rule of RETELL_SETUP_RULES) ui.check(!findings.includes(rule), RULE_LABELS[rule]);
  const text = JSON.stringify(setup);
  ui.check(
    !['750', '950', '7,50', '9,50', 'available'].some((value) => text.includes(value)),
    'Kein Preis und keine Verfügbarkeit in der Einrichtung',
  );

  ui.print(
    '\n   A benennt „Pizza Tonno“ in „Pizza Thunfisch“ um und nimmt die Limonade von der Karte:',
  );
  await change(migrator, a, `update menu_items set name = $1 where name = $2`, [
    'Pizza Thunfisch',
    'Pizza Tonno',
  ]);
  await change(migrator, a, `update menu_items set archived_at = now() where name = $1`, [
    'Limonade',
  ]);
  const changedSpec = await specOf(a);
  const changedKeywords = buildRetellSetup(changedSpec).agent.boosted_keywords;
  const changedFingerprint = agentSpecFingerprint(changedSpec);
  ui.print(`   Hörhilfe-Wörter jetzt: ${changedKeywords.join(' · ')}`);
  ui.check(
    changedKeywords.includes('Pizza Thunfisch') &&
      !changedKeywords.includes('Pizza Tonno') &&
      !changedKeywords.includes('Limonade'),
    'Neuer Name in der Hörhilfe, alter Name und entferntes Gericht nicht mehr',
  );
  ui.check(
    changedFingerprint !== fingerprintA,
    `Neuer Fingerabdruck ${short(changedFingerprint)} — die Einrichtung muss neu abgeglichen werden`,
  );

  ui.print('\n   A setzt die Pizza Salami auf „gerade nicht verfügbar“:');
  await change(migrator, a, `update menu_items set available = false where name = $1`, [
    'Pizza Salami',
  ]);
  const offFingerprint = agentSpecFingerprint(await specOf(a));
  ui.check(
    offFingerprint === changedFingerprint,
    `Gleicher Fingerabdruck ${short(offFingerprint)} — ob ein Gericht da ist, fragt die KI im Gespräch ab`,
  );

  ui.print('\n   Restaurant B:');
  const specB = await specOf(b);
  ui.check(
    agentSpecFingerprint(specB) === fingerprintB &&
      specB.prompt_dish_names.join('|') === 'Currywurst' &&
      !specB.restaurant_name.includes('Pizzeria'),
    `B unverändert (Fingerabdruck ${short(fingerprintB)}), nur seine eigene Karte`,
  );

  await demoVoiceFlow(migrator, ui, a, b, setup.flow, { query: 'Pizza Margherita', size: 'groß' });
}
