import { randomUUID } from 'node:crypto';
import { readCallbackTickets } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { runAsTenant, seedAlwaysOpen, seedIntakeTablet } from '@fluvo/db/testing';
import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCallContext,
} from '@fluvo/module-voice';
import {
  RETELL_HANDOVER,
  RETELL_HANDOVER_TEXTS,
  type CallbackTicketView,
  type RetellFlow,
} from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';
import {
  fieldOf,
  NO_ANSWER,
  walkFlow,
  type Delivered,
  type FlowWalk,
} from './demo-voice-flow-walk.js';

// Teil „Gesprächsablauf im Prüfstand“ der Einrichtung aus der Karte: Gänge durch den Gesprächsablauf, den die Vorlage
// für Restaurant A gebaut hat, erst die Bestellung, dann die Übergabe an einen Menschen. Die Werkzeuge beantwortet der echte Handler des Moduls `voice` gegen die
// Wegwerf-Datenbank; im glatten Fall entsteht eine echte Bestellung im erfundenen Restaurant. Der Gast antwortet fest
// vorgegeben, die freie Sprache des Modells spielt die Vorführung nicht nach. Kein Retell, kein Netz.

const NAME = 'Erika Beispiel (erfunden)';
// Erfundene Testnummer aus dem Bereich +49 30 23125 …; sie erscheint nie in der Ausgabe.
const CALLER = '+49 30 23125 061';
// Die zweite Nummer des Restaurants, wie der Server sie vor dem Abheben mitgibt; ebenso erfunden.
const PER_CALL = { [RETELL_HANDOVER.numberVariable]: '+493023125079' };
const ADDRESS_WITHOUT_POSTAL_CODE = { street: 'Erfundene Gasse', house_number: '7' };

export interface FlowDish {
  readonly query: string;
  readonly size: string;
}

const callId = (): string => `demo_flow_${randomUUID().replaceAll('-', '')}`;

export async function demoVoiceFlow(
  migrator: Migrator,
  ui: DemoUi,
  tenantId: string,
  otherTenantId: string,
  flow: RetellFlow,
  dish: FlowDish,
): Promise<void> {
  await seedAlwaysOpen(migrator, tenantId);
  // Ohne erreichbares Annahme-Tablet nimmt flovu am Telefon keine Bestellung an.
  await seedIntakeTablet(migrator, tenantId);
  const now = new Date();

  // Ein Aufruf wie von Retell: über den Handler, gebunden an A. Ein 503 wiederholt Retell einmal; scheitert auch die
  // Wiederholung, bekommt Retell keine Antwort.
  const deliverFor =
    (call: string, callerPhone: string | null = CALLER) =>
    (name: string) =>
    async (args: unknown): Promise<Delivered> => {
      const ctx: CheckCallContext = { callId: call, now, callerPhone };
      for (const attempt of ['Erster Versuch', 'Wiederholung durch Retell']) {
        const answer = await handleFunctionCall({ name, args }, ctx, {
          checks: tenantCheckPort(tenantId),
          report: () => undefined,
          elapsedMs: () => 0,
          startedMs: 0,
          checkAnswer: checkAnswerBySchema,
          expired: () => false,
          repeats: createCallRepeats().of('tenant', 'call'),
        });
        if (!('unavailable' in answer)) {
          const outcome = fieldOf(answer, 'result.outcome') ?? fieldOf(answer, 'error');
          const next = fieldOf(answer, 'result.next_step') ?? fieldOf(answer, 'next_step');
          ui.print(
            `        flovu antwortet: ${String(outcome)} → nächster Schritt ${String(next)}`,
          );
          return answer;
        }
        ui.print(
          `        ${attempt}: flovu antwortet 503 (${answer.unavailable === 'conversation_busy' ? 'Gespräch gerade belegt' : 'Ausgang unklar'})`,
        );
      }
      ui.print('        Retell bekommt keine Antwort');
      return NO_ANSWER;
    };

  const orderOfCall = (call: string): Promise<string> =>
    runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(
        `select coalesce(order_id::text, '') as order_id from voice_calls where provider_call_id = $1`,
        [call],
      );
      const value: unknown = fieldOf(res.rows[0], 'order_id');
      return typeof value === 'string' ? value : '';
    });

  // Offene Angebote des Anrufs: abgelegt und noch nicht ungültig.
  const openQuotes = (call: string): Promise<number> =>
    runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(
        `select count(*)::int as n
           from order_quotes q join voice_calls c on q.conversation_ref::text = c.id::text
          where c.provider_call_id = $1 and q.superseded_at is null`,
        [call],
      );
      const value: unknown = fieldOf(res.rows[0], 'n');
      return typeof value === 'number' ? value : -1;
    });

  ui.print(
    '\n   Gesprächsablauf im Prüfstand: Gänge durch den Ablauf, den die Vorlage für A gebaut hat.\n' +
      '   Das ist unser eigener Prüfstand, nicht Retell. Die Antworten von flovu sind echt, die des Gasts fest\n' +
      '   vorgegeben; was das Sprachmodell frei sagt, spielt er nicht nach. Was Retell wirklich tut, zeigt erst\n' +
      '   ein Probeanruf bei Retell im Browser (Web-Call).',
  );

  // Gang 1: der glatte Fall, von der KI-Ansage bis zum Ende.
  ui.print('\n   (1) Glatter Fall: eine Pizza zum Abholen.');
  const smooth = callId();
  const deliverSmooth = deliverFor(smooth);
  const walk = walkFlow(flow, ui.print);
  walk.enter(flow.start_node_id);
  ui.print(`        Gast (fest vorgegeben): „Zwei ${dish.query} ${dish.size}, bitte.“`);
  const checked = await walk.call(deliverSmooth('check_menu_item'), {
    query: dish.query,
    size: dish.size,
  });
  const itemId = fieldOf(checked, 'result.item_id');
  const variantId = fieldOf(checked, 'result.variant_id');
  if (typeof itemId !== 'string' || typeof variantId !== 'string') {
    throw new Error('Vorführung: Gericht nicht gefunden');
  }
  const pickup = {
    order_type: 'pickup',
    items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
    contact_name: NAME,
  };
  walk.guest(`Das ist alles, ich hole ab. Auf den Namen ${NAME}.`, 'e_take_done');
  await walk.call(deliverSmooth('quote_order'), pickup);
  walk.guest('Ja, genau so.', 'e_summary_yes');
  await walk.call(deliverSmooth('create_order'));
  const smoothOrder = await orderOfCall(smooth);
  ui.check(
    walk.at().id === 'end_ordered' && (walk.lastSaid() ?? '').includes('aufgenommen'),
    'Endet mit dem festen Satz „aufgenommen“, danach Auf Wiederhören',
  );
  ui.check(smoothOrder !== '', 'Die Bestellung steht in der Datenbank, am Anruf vermerkt');

  // Die übrigen Gänge beginnen beim Angebot; die Aufnahme davor verläuft wie im glatten Fall.
  const fromQuote = (): { readonly call: string; readonly walk: FlowWalk } => {
    const call = callId();
    const walk = walkFlow(flow, ui.print, PER_CALL);
    ui.print('        (Einstieg beim Angebot; die Aufnahme davor wie in (1))');
    walk.enter('quote');
    return { call, walk };
  };
  // Eine andere Verbindung hält das Gespräch gesperrt: flovu wartet die Sperrfrist ab und antwortet 503.
  const whileLocked = async (call: string, run: () => Promise<unknown>): Promise<void> => {
    await migrator.query('begin');
    try {
      await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      const locked = await migrator.query(
        `select id from voice_calls where provider_call_id = $1 for update`,
        [call],
      );
      if (locked.rowCount !== 1) throw new Error('Vorführung: Anruf nicht gesperrt');
      await run();
    } finally {
      await migrator.query('rollback');
    }
  };
  const nothingOrdered = async (call: string): Promise<boolean> => (await orderOfCall(call)) === '';

  ui.print(
    '\n   (2) Lieferung ohne Postleitzahl: Die KI schickt die Adresse ohne Postleitzahl ab.',
  );
  const noPostal = fromQuote();
  await noPostal.walk.call(deliverFor(noPostal.call)('quote_order'), {
    ...pickup,
    order_type: 'delivery',
    delivery_address: ADDRESS_WITHOUT_POSTAL_CODE,
  });
  ui.check(
    noPostal.walk.at().id === 'take' &&
      noPostal.walk.lastSaid() === 'Für die Lieferung brauche ich noch die Postleitzahl.',
    'Die KI fragt mit dem Satz von flovu nach der Postleitzahl und ist zurück in der Aufnahme',
  );
  ui.check(
    (await nothingOrdered(noPostal.call)) && (await openQuotes(noPostal.call)) === 0,
    'Kein Angebot, keine Bestellung',
  );

  ui.print('\n   (3a) Der Gast ändert etwas nach der Zusammenfassung.');
  const change = fromQuote();
  await change.walk.call(deliverFor(change.call)('quote_order'), pickup);
  change.walk.guest('Moment, lieber drei statt zwei.', 'e_summary_change');
  ui.check(
    change.walk.at().id === 'take' && (await nothingOrdered(change.call)),
    'Nichts bestellt, zurück in der Aufnahme',
  );

  ui.print('\n   (3b) Der Gast sagt Nein.');
  const no = fromQuote();
  await no.walk.call(deliverFor(no.call)('quote_order'), pickup);
  no.walk.guest('Nein, doch nicht.', 'e_summary_no');
  ui.check(
    no.walk.at().id === 'end_cancel' &&
      (no.walk.lastSaid() ?? '').includes('nehme ich nichts auf') &&
      (await nothingOrdered(no.call)),
    'Nichts bestellt, Ende mit dem festen Satz „nehme ich nichts auf“',
  );

  ui.print(
    '\n   (4) flovu antwortet beim Anlegen nicht: Eine andere Verbindung hält das Gespräch gesperrt,\n' +
      '       flovu wartet die Sperrfrist ab und antwortet 503.',
  );
  const silent = fromQuote();
  await silent.walk.call(deliverFor(silent.call)('quote_order'), pickup);
  silent.walk.guest('Ja, bitte.', 'e_summary_yes');
  await whileLocked(silent.call, () => silent.walk.call(deliverFor(silent.call)('create_order')));
  ui.check(
    silent.walk.at().id === 'ticket_unclear' &&
      silent.walk.lastSaid() === RETELL_HANDOVER_TEXTS.unclear,
    'Der feste Satz „unklar“: Die KI behauptet weder angelegt noch nicht angelegt',
  );
  await silent.walk.call(deliverFor(silent.call)('escalate_to_human'), { reason: 'technical' });
  ui.check(
    silent.walk.at().type === 'transfer_call' &&
      silent.walk.lastSaid() === RETELL_HANDOVER_TEXTS.callback,
    'Danach der Rückruf-Zettel, dann wird durchgestellt',
  );
  ui.check(await nothingOrdered(silent.call), 'Tatsächlich nichts angelegt');

  // Was Annahme und Inhaber unter „Zurückrufen“ sehen.
  const openTickets = async (tenant: string): Promise<readonly CallbackTicketView[]> =>
    (await withTenant(tenant, (tx) => readCallbackTickets(tx, now))).open;
  const newTicket = async (before: readonly CallbackTicketView[]): Promise<CallbackTicketView> => {
    const known = new Set(before.map((t) => t.ticket_id));
    const added = (await openTickets(tenantId)).filter((t) => !known.has(t.ticket_id));
    const [only] = added;
    if (only === undefined || added.length !== 1) {
      throw new Error(`Vorführung: ein neuer Zettel erwartet, ${added.length} gefunden`);
    }
    return only;
  };
  const draft = { order_type: pickup.order_type, items: pickup.items };

  ui.print('\n   (5) Der Gast verlangt mitten in der Bestellung einen Menschen.');
  let before = await openTickets(tenantId);
  const human = fromQuote();
  await human.walk.call(deliverFor(human.call)('quote_order'), pickup);
  human.walk.globalNode('Ach, geben Sie mir bitte jemanden vom Restaurant.');
  ui.check(
    human.walk.lastSaid() === RETELL_HANDOVER_TEXTS.wait,
    'Die KI sagt nur „Einen Moment bitte.“ und legt dabei den Rückruf-Zettel an',
  );
  await human.walk.call(deliverFor(human.call)('escalate_to_human'), {
    reason: 'asked_for_human',
    draft,
  });
  const ticket = await newTicket(before);
  const [dishOnTicket] = ticket.draft?.items ?? [];
  ui.check(
    ticket.reason === 'asked_for_human' &&
      dishOnTicket?.item_id === itemId &&
      dishOnTicket.variant_id === variantId &&
      dishOnTicket.quantity === 2,
    'Am Tablet steht der Zettel mit den bisher genannten Gerichten: zweimal, in der richtigen Größe',
  );
  ui.check(
    ticket.callback_phone !== null && human.walk.lastSaid() === RETELL_HANDOVER_TEXTS.callback,
    'Eine Rückrufnummer ist da: Die KI sagt den Rückruf zu und stellt durch',
  );
  ui.check(await nothingOrdered(human.call), 'Bestellt ist nichts');
  ui.check(
    (await openTickets(otherTenantId)).length === 0,
    'Restaurant B sieht von diesem Zettel nichts',
  );

  ui.print('\n   (6) Wie (5), aber das Durchstellen kommt nicht zustande.');
  human.walk.transferFails();
  ui.check(
    human.walk.at().type === 'end' &&
      human.walk.lastSaid() === RETELL_HANDOVER_TEXTS.transferFailedCallback,
    'Der Gast hört es ehrlich, der Rückruf bleibt zugesagt',
  );

  ui.print('\n   (7) Der Gast ruft mit unterdrückter Nummer an und nennt keine.');
  before = await openTickets(tenantId);
  const hidden = walkFlow(flow, ui.print, PER_CALL);
  hidden.enter(flow.start_node_id);
  hidden.globalNode('Ich möchte mich beschweren.');
  await hidden.call(deliverFor(callId(), null)('escalate_to_human'), { reason: 'complaint' });
  ui.check(
    (await newTicket(before)).callback_phone === null &&
      hidden.lastSaid() === RETELL_HANDOVER_TEXTS.noCallback,
    'Zettel ohne Nummer: Die KI stellt durch und verspricht keinen Rückruf',
  );

  ui.print('\n   (8) Der Zettel lässt sich nicht anlegen, und auch das Durchstellen scheitert.');
  before = await openTickets(tenantId);
  const lost = fromQuote();
  await lost.walk.call(deliverFor(lost.call)('quote_order'), pickup);
  lost.walk.globalNode('Kann ich bitte mit jemandem sprechen?');
  await whileLocked(lost.call, () =>
    lost.walk.call(deliverFor(lost.call)('escalate_to_human'), {
      reason: 'asked_for_human',
      draft,
    }),
  );
  ui.check(
    lost.walk.at().type === 'transfer_call' &&
      lost.walk.lastSaid() === RETELL_HANDOVER_TEXTS.noCallback,
    'Trotzdem wird durchgestellt, ohne Rückruf-Versprechen',
  );
  lost.walk.transferFails();
  ui.check(
    lost.walk.lastSaid() === RETELL_HANDOVER_TEXTS.transferFailed &&
      (await openTickets(tenantId)).length === before.length,
    'Kein Zettel, also auch danach kein Rückruf-Versprechen: „Bitte rufen Sie später noch einmal an.“',
  );
}
