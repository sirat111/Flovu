import { checkRetellSetup } from '@fluvo/module-voice';
import {
  RETELL_NO_DESIRED_TIME_TEXT,
  RETELL_ORDER_PART_YES_CONDITION,
  RETELL_ORDER_SUMMARY_TEXT,
  RETELL_QUOTE_PART_FIELDS,
  RETELL_QUOTE_START_VARIABLE,
  RETELL_QUOTE_VARIABLES,
  retellOrderPartText,
  SUMMARY_PART_NUMBERS,
  type RetellSetup,
  type RetellSetupRule,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  brokenOrder,
  byPrompt,
  byValues,
  NODE,
  nodeById,
  toolNamed,
  withCreateOrder,
  withoutCreateOrder,
} from './helpers/retell-create-order.js';
import { edgesOf } from './helpers/retell-setup.js';

// Eine große Bestellung hört der Gast ganz: Der Server teilt sie, der Ablauf liest jeden Teil und fragt danach, und erst
// auf die Zusammenfassung am Ende folgt die Frage, ob bestellt werden soll. Dazu der Satz zur Wunschzeit und die Notiz.
// Erfundene Texte.

type Mutation = (setup: RetellSetup) => void;
const findings = (mutate: Mutation): readonly RetellSetupRule[] =>
  checkRetellSetup(brokenOrder(mutate));
const partId = (part: number): string => `part_${part}`;
const Q = RETELL_QUOTE_VARIABLES;

describe('a large order read in parts', () => {
  it('starts with the part the server names, at the first call and after a silent correction', () => {
    const { flow } = withCreateOrder();
    for (const check of [NODE.quoteCheck, NODE.quoteRetryCheck]) {
      const byStart = (nodeById(flow, check).edges ?? []).flatMap((edge) => {
        const condition = edge.transition_condition;
        if (condition.type !== 'equation') return [];
        const start = condition.equations.find(
          (eq) => eq.left === `{{${RETELL_QUOTE_START_VARIABLE}}}`,
        );
        return start === undefined ? [] : [[start.right, edge.destination_node_id]];
      });
      expect(Object.fromEntries(byStart), check).toEqual({
        summary: NODE.summary,
        ...Object.fromEntries(SUMMARY_PART_NUMBERS.map((part) => [partId(part), partId(part)])),
      });
    }
  });

  it.each(SUMMARY_PART_NUMBERS)('goes on from part %i only after the guest agreed', (part) => {
    const { flow } = withCreateOrder();
    const node = nodeById(flow, partId(part));
    expect(node.type).toBe('conversation');
    expect(node.interruption_sensitivity).toBe(0);
    expect(node.instruction).toEqual({ type: 'static_text', text: retellOrderPartText(part) });
    const next = part === 1 ? NODE.summary : partId(part - 1);
    const forward = edgesOf(node).filter((edge) => edge.destination_node_id === next);
    expect(forward.map((edge) => edge.transition_condition)).toEqual([
      { type: 'prompt', prompt: RETELL_ORDER_PART_YES_CONDITION },
    ]);
    // Ändern und Abbrechen gehen wie an der Zusammenfassung; angelegt wird von hier nie.
    const others = edgesOf(node)
      .map((edge) => edge.destination_node_id)
      .filter((id) => id !== next);
    expect(others).toEqual([NODE.comboAnswer, NODE.take, NODE.endCancel]);
  });

  it('keeps every part from the answer of quote_order and starts empty', () => {
    const setup = withCreateOrder();
    expect(toolNamed(setup, 'quote_order').response_variables).toMatchObject(
      RETELL_QUOTE_PART_FIELDS,
    );
    for (const name of Object.keys(RETELL_QUOTE_PART_FIELDS)) {
      expect(setup.flow.default_dynamic_variables[name], name).toBe('');
    }
  });

  it.each<[string, Mutation]>([
    [
      'a check of the quote that knows no parts',
      (s) => {
        const check = nodeById(s.flow, NODE.quoteCheck);
        check.edges = (check.edges ?? []).filter(
          (edge) => !edge.destination_node_id.startsWith('part_'),
        );
      },
    ],
    [
      'one part missing at the check',
      (s) => {
        const check = nodeById(s.flow, NODE.quoteRetryCheck);
        check.edges = (check.edges ?? []).filter((edge) => edge.destination_node_id !== 'part_4');
      },
    ],
    [
      'a part skipped on the way to the summary',
      (s) => {
        const part = nodeById(s.flow, NODE.part3);
        for (const edge of part.edges ?? []) {
          if (edge.destination_node_id === NODE.part2) edge.destination_node_id = NODE.part1;
        }
      },
    ],
    [
      'a wrong part first',
      (s) => {
        for (const edge of nodeById(s.flow, NODE.quoteCheck).edges ?? []) {
          if (edge.destination_node_id === NODE.part2) edge.destination_node_id = NODE.part1;
        }
      },
    ],
    [
      'a part the guest can talk over',
      (s) => {
        nodeById(s.flow, NODE.part2).interruption_sensitivity = 0.8;
      },
    ],
    [
      'a part without the answer of the guest',
      (s) => {
        const part = nodeById(s.flow, NODE.part2);
        delete part.edges;
        part.always_edge = byPrompt('e_probe', 'Always', NODE.part1);
      },
    ],
    [
      'a second way from a part to the next one',
      (s) => {
        nodeById(s.flow, NODE.part2).else_edge = byPrompt('e_probe', 'Else', NODE.part1);
      },
    ],
    [
      'a part with another sentence',
      (s) => {
        nodeById(s.flow, NODE.part2).instruction = {
          type: 'static_text',
          text: '{{quote_part_2}} Passt?',
        };
      },
    ],
    [
      'a part left to the words of the model',
      (s) => {
        nodeById(s.flow, NODE.part2).instruction = {
          type: 'prompt',
          text: retellOrderPartText(2),
        };
      },
    ],
    [
      'a part that is a global node',
      (s) => {
        nodeById(s.flow, NODE.part2)['global_node_setting'] = { condition: 'Probe.' };
      },
    ],
    [
      'examples that lead past the condition',
      (s) => {
        nodeById(s.flow, NODE.part2)['finetune_transition_examples'] = [
          { transcript: [], destination_node_id: NODE.part1 },
        ];
      },
    ],
    [
      'a part Retell may skip',
      (s) => {
        nodeById(s.flow, NODE.part2)['skippable'] = true;
      },
    ],
    [
      'a part without the way back to change something',
      (s) => {
        const part = nodeById(s.flow, NODE.part2);
        part.edges = (part.edges ?? []).filter((edge) => edge.destination_node_id !== NODE.take);
      },
    ],
    [
      'a no to a part that goes on instead of ending',
      (s) => {
        for (const edge of nodeById(s.flow, NODE.part2).edges ?? []) {
          if (edge.destination_node_id === NODE.endCancel) edge.destination_node_id = NODE.take;
        }
      },
    ],
    [
      'a start the check knows but sends to the end',
      (s) => {
        for (const edge of nodeById(s.flow, NODE.quoteCheck).edges ?? []) {
          if (edge.destination_node_id === NODE.part2) {
            edge.destination_node_id = NODE.endNotCompleted;
          }
        }
      },
    ],
    [
      'a start the check sends to the end before it reads the part',
      (s) => {
        const check = nodeById(s.flow, NODE.quoteCheck);
        const at = (check.edges ?? []).findIndex((e) => e.destination_node_id === NODE.part2);
        check.edges?.splice(
          at,
          0,
          byValues('e_probe', [[RETELL_QUOTE_START_VARIABLE, 'part_2']], NODE.endNotCompleted),
        );
      },
    ],
    [
      'a part reached from the order round',
      (s) => {
        nodeById(s.flow, NODE.take).edges?.push(
          byPrompt('e_probe', 'Der Gast will die Bestellung hören.', NODE.part2),
        );
      },
    ],
  ])('rejects %s', (_label, mutate) => {
    expect(findings(mutate)).toEqual(['order_read_in_full']);
  });

  it('rejects the summary behind the wrong part, or from the check without asking where to start', () => {
    expect(
      findings((s) => {
        for (const edge of nodeById(s.flow, NODE.part2).edges ?? []) {
          if (edge.destination_node_id === NODE.part1) edge.destination_node_id = NODE.summary;
        }
      }),
    ).toEqual(['order_summary_after_quote', 'order_read_in_full']);
    expect(
      findings((s) => {
        const check = nodeById(s.flow, NODE.quoteCheck);
        check.edges = (check.edges ?? []).map((edge) =>
          edge.id === 'e_qc_ok'
            ? byValues(
                edge.id,
                [
                  [Q.ok, 'true'],
                  [Q.next, 'proceed'],
                ],
                NODE.summary,
              )
            : edge,
        );
      }),
    ).toEqual(['order_summary_after_quote']);
  });

  it('never creates the order from a part', () => {
    expect(
      findings((s) => {
        nodeById(s.flow, NODE.part1).edges?.push(
          byPrompt('e_probe', RETELL_ORDER_PART_YES_CONDITION, NODE.order),
        );
      }),
    ).toEqual(['order_after_yes']);
  });

  it.each<[string, Mutation]>([
    [
      'a part from another field',
      (s) => {
        toolNamed(s, 'quote_order').response_variables = {
          ...toolNamed(s, 'quote_order').response_variables,
          quote_part_2: 'summary_parts.part_1',
        };
      },
    ],
    [
      'a preset start',
      (s) => {
        s.flow.default_dynamic_variables[RETELL_QUOTE_START_VARIABLE] = 'summary';
      },
    ],
    [
      'a part set by another function',
      (s) => {
        toolNamed(s, 'check_menu_item').response_variables = {
          ...toolNamed(s, 'check_menu_item').response_variables,
          quote_part_1: 'say',
        };
      },
    ],
  ])('takes the parts only from the server: rejects %s', (_label, mutate) => {
    expect(findings(mutate)).toEqual(['quote_variables_from_server']);
  });

  it('asks for the order only once, at the very end', () => {
    const { flow } = withCreateOrder();
    const asking = flow.nodes.filter((node) =>
      (node.instruction?.text ?? '').includes('Soll ich das so bestellen?'),
    );
    expect(asking.map((node) => node.id).sort()).toEqual([NODE.requote, NODE.summary].sort());
    expect(nodeById(flow, NODE.summary).instruction?.text).toBe(RETELL_ORDER_SUMMARY_TEXT);
  });
});

describe('a desired time', () => {
  it('is refused in the fixed words, in the prompt for every node, and never confirmed', () => {
    const { flow } = withCreateOrder();
    expect(flow.global_prompt.split(RETELL_NO_DESIRED_TIME_TEXT)).toHaveLength(2);
    expect(flow.global_prompt).toContain('bestätige keine Zeit und keinen Tag');
  });

  // Ein Ja auf diese Frage legt nichts an. Fragte sie nach dem Bestellen, legte der Gast danach vielleicht auf.
  it('is refused with a question that does not sound like placing the order', () => {
    expect(RETELL_NO_DESIRED_TIME_TEXT).toMatch(/\?$/);
    expect(RETELL_NO_DESIRED_TIME_TEXT).not.toMatch(/bestell/i);
  });

  it('is refused every time, but the question comes only once', () => {
    const { flow } = withCreateOrder();
    expect(flow.global_prompt).toContain(
      'Nennt er danach noch einmal eine Zeit, sag nur: „Eine Zeit kann ich leider nicht zusagen."',
    );
  });

  it('cannot fall silent: the setup check wants the sentence as long as quote_order takes no time', () => {
    const withoutSentence: Mutation = (s) => {
      s.flow.global_prompt = s.flow.global_prompt.replace(RETELL_NO_DESIRED_TIME_TEXT, 'Gern.');
    };
    expect(findings(withoutSentence)).toEqual(['desired_time_refused']);
    // Auch ohne `create_order`: Schon das Angebot nähme die Zeit still nicht mit.
    const setup = withoutCreateOrder();
    withoutSentence(setup);
    expect(checkRetellSetup(setup)).toEqual(['desired_time_refused']);
  });

  it('needs no refusal once quote_order takes the time', () => {
    expect(
      findings((s) => {
        s.flow.global_prompt = s.flow.global_prompt.replace(RETELL_NO_DESIRED_TIME_TEXT, 'Gern.');
        const quote = toolNamed(s, 'quote_order');
        const properties: unknown = quote.parameters['properties'];
        quote.parameters = {
          ...quote.parameters,
          properties: {
            ...(typeof properties === 'object' ? properties : {}),
            requested_time: { type: 'string', description: 'Probe.' },
          },
        };
      }),
    ).toEqual([]);
  });
});

// Auf die Rückfrage nach Name, Straße oder Rufnummer sagt der Gast manchmal mehr: Das ginge an der Aufnahme vorbei
// ungeprüft ins Angebot oder verloren.
describe('an answer to a question about the order that says more', () => {
  it('goes back to the order round, before the quote is made anew', () => {
    const { flow } = withCreateOrder();
    const ask = nodeById(flow, NODE.quoteAsk);
    expect(ask.edges?.map((edge) => edge.destination_node_id)).toEqual([NODE.endCancel, NODE.take]);
    const change = ask.edges?.[1]?.transition_condition;
    expect(change?.type === 'prompt' ? change.prompt : '').toMatch(
      /außer der erfragten Angabe .*ändern oder ergänzen.*Wunschzeit/,
    );
    expect(ask.else_edge?.destination_node_id).toBe(NODE.quote);
  });
});

// Retell prüft die Wege, bevor die KI antwortet. „Ja, und ich habe eine Nussallergie“ führte sonst weiter bis zur
// Bestellung, und der Gast hörte nie, dass die Küche davon nichts erfährt.
describe('an allergy named together with a yes', () => {
  const { flow } = withCreateOrder();
  const conditionOf = (id: string, edge: string): string => {
    const condition = nodeById(flow, id).edges?.find((e) => e.id === edge)?.transition_condition;
    return condition?.type === 'prompt' ? condition.prompt : '';
  };
  const confirming = [NODE.summary, NODE.requote, 'part_1'];

  it.each([
    ...confirming.map((id) => [id, `e_${id}_change`]),
    [NODE.quoteAsk, 'e_quote_ask_change'],
    [NODE.comboHint, 'e_combo_neither'],
    [NODE.comboAnswer, 'e_combo_change'],
  ])('leads from %s back to the order round', (id, edge) => {
    expect(conditionOf(id, edge)).toMatch(
      /letzten Antwort eine Allergie oder Unverträglichkeit, von der vorher noch keine Rede war/,
    );
    expect(nodeById(flow, id).edges?.find((e) => e.id === edge)?.destination_node_id).toBe(
      NODE.take,
    );
  });

  it.each([
    ...confirming.map((id) => [id, `e_${id}_yes`]),
    [NODE.take, 'e_take_done'],
    [NODE.take, 'e_take_deliver'],
    ['delivery', 'e_delivery_done'],
  ])('does not lead on from %s', (id, edge) => {
    // „Ja, und denken Sie an die Allergie“ ist ein Ja: Der Gast hat den Satz schon gehört, sonst ginge es im Kreis.
    expect(conditionOf(id, edge)).toContain(
      'Eine Allergie oder Unverträglichkeit, von der vorher noch keine Rede war, nennt er in seiner letzten Antwort nicht.',
    );
  });

  // Der Server gibt den Hinweis nur einmal: Ginge „Ja, gern, und ich habe eine Nussallergie“ an der Antwort vorbei,
  // zahlte der Gast den Kartenpreis. Ebenso bliebe ein abgelehntes Angebot in der Bestellung.
  it('never bypasses the answer to a combo', () => {
    expect(conditionOf(NODE.comboHint, 'e_combo_neither')).toMatch(
      /\. Zum Angebot sagt er weder ja noch nein\.$/,
    );
    for (const id of confirming) {
      expect(conditionOf(id, `e_${id}_change`)).toMatch(
        /\. Das Angebot lehnt er dabei nicht ab\.$/,
      );
    }
  });
});

describe('what the AI says „notiert" to', () => {
  const { flow } = withCreateOrder();
  const take = nodeById(flow, NODE.take).instruction?.text ?? '';

  it('is only what ends up on the order', () => {
    expect(flow.global_prompt).toContain(
      'Sag dann zu Gerichten, Name, Adresse, Abholung und Lieferung nur „notiert"',
    );
    expect(flow.global_prompt).toContain('Alles andere bestätigst du nie mit „notiert"');
  });

  it('is not a phone number: which one counts, the guest hears in the summary', () => {
    expect(flow.global_prompt).toContain('Nennt der Gast eine Rufnummer, sag nur „Danke."');
  });

  it('takes the banknote for the change as a note', () => {
    expect(take).toContain('„ich habe nur einen Fünfziger"');
  });

  // Die Notiz steht auf dem Bon. Läse der Fahrer dort „ist schon bezahlt“, kassierte er vielleicht nicht.
  it('never takes the word of a guest that he has paid as a note', () => {
    for (const id of [NODE.take, 'delivery']) {
      expect(nodeById(flow, id).instruction?.text).toContain(
        'Sagt der Gast, er habe schon bezahlt oder müsse nichts bezahlen, schreib auch das nicht als Notiz und sag: „Das kann ich hier leider nicht vermerken."',
      );
    }
    const properties: unknown = toolNamed(withCreateOrder(), 'quote_order').parameters;
    expect(JSON.stringify(properties)).toContain('Nie, dass schon bezahlt sei');
  });

  it('names the dish when a note is for one dish only', () => {
    expect(take).toContain('Gilt der Hinweis nur einem Gericht, nenn es dazu');
  });
});

describe('a wish about preparation or handover', () => {
  it('goes to the server as one note of the order, never as an extra, a time or an allergy', () => {
    const setup = withCreateOrder();
    const take = nodeById(setup.flow, NODE.take).instruction?.text ?? '';
    expect(take).toContain('„Das schreibe ich als Notiz dazu."');
    expect(take).toMatch(/Keine Notiz sind[^.]*Extras[^.]*Zeit[^.]*Allergien/);
    const properties: unknown = toolNamed(setup, 'quote_order').parameters['properties'];
    const note: unknown =
      typeof properties === 'object' && properties !== null
        ? Reflect.get(properties, 'note')
        : undefined;
    expect(JSON.stringify(note)).toMatch(/weglassen/);
  });

  // „Bitte beim Nachbarn klingeln“ sagt der Gast oft erst, wenn er die Adresse nennt.
  it('is taken the same way while the guest names the address', () => {
    const { flow } = withCreateOrder();
    const sentences = (id: string): string[] =>
      (nodeById(flow, id).instruction?.text ?? '')
        .split('\n')
        .filter((line) => line.includes('„Das schreibe ich als Notiz dazu."'));
    expect(sentences('delivery')).toHaveLength(1);
    expect(sentences('delivery')).toEqual(sentences(NODE.take));
  });
});

// Fehlte der Weg zu einem Ergebnis, endete das Gespräch dort mit „kann ich nicht abschließen“, obwohl der Server nur
// eine Frage hatte. `Record` über die Schritte des Schemas: Ein neuer Schritt braucht hier einen Weg. Nach der
// Wunschzeit (`ask_time`) fragt der Server nur, wenn die KI eine nennt; dafür hat die Vorlage noch keine Argumente.
describe('the way on after the quote', () => {
  const WAY: Readonly<Record<Exclude<SavedOrderQuoteCheck['next_step'], 'ask_time'>, string>> = {
    proceed: NODE.summary,
    offer_combo: NODE.comboHint,
    ask_name: NODE.quoteAsk,
    ask_street: NODE.quoteAsk,
    ask_phone: NODE.quoteAsk,
    ask_choice: NODE.hintBack,
    ask_postal_code: NODE.hintBack,
    ask_district: NODE.hintBack,
    offer_alternative: NODE.hintBack,
    inform_closed: NODE.endClosed,
    hand_to_human: NODE.endNotCompleted,
  };

  it.each(Object.entries(WAY))('leads from %s to %s, at both checks', (step, destination) => {
    const { flow } = withCreateOrder();
    for (const check of [NODE.quoteCheck, NODE.quoteRetryCheck]) {
      const first = (nodeById(flow, check).edges ?? []).find((edge) => {
        const condition = edge.transition_condition;
        return (
          condition.type === 'equation' &&
          condition.equations.some((eq) => eq.left === `{{${Q.next}}}` && eq.right === step)
        );
      });
      expect(first?.destination_node_id, check).toBe(destination);
    }
  });
});

describe('a call that ends because the restaurant closed', () => {
  it('says so with the sentence of the server and ends, instead of asking on for dishes', () => {
    const { flow } = withCreateOrder();
    const end = nodeById(flow, NODE.endClosed);
    expect(end.type).toBe('end');
    expect(end.instruction?.text).toMatch(
      /^\{\{quote_say\}\} .*nichts bestellt\. Auf Wiederhören!$/,
    );
    const incoming = flow.nodes
      .flatMap(edgesOf)
      .filter((edge) => edge.destination_node_id === NODE.endClosed);
    expect(incoming).toHaveLength(2);
    for (const edge of incoming) {
      expect(JSON.stringify(edge.transition_condition)).toContain('"inform_closed"');
    }
  });
});
