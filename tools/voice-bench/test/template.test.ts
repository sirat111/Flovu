import {
  buildFallbackSetup,
  buildRetellSetup,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  RETELL_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import { describe, expect, it } from 'vitest';
import { fallbackTemplate, orderTemplate, templateDrift, templates } from '../src/template.js';

describe('Vorlage des Prüfstands', () => {
  it('ist die Einrichtung, die der Erzeuger im Repo baut, in seiner Fassung', () => {
    const template = orderTemplate();
    expect(template.version).toBe(RETELL_TEMPLATE_VERSION);
    expect(template.setup).toEqual(buildRetellSetup(template.spec));
    expect(template.spec.template_version).toBe(RETELL_TEMPLATE_VERSION);
    const fallback = fallbackTemplate();
    expect(fallback.version).toBe(RETELL_FALLBACK_TEMPLATE_VERSION);
    expect(fallback.setup).toEqual(buildFallbackSetup(fallback.spec));
  });

  it('besteht die Prüfliste, an der auch das Veröffentlichen hängt', () => {
    expect(orderTemplate().violations).toEqual([]);
    expect(fallbackTemplate().violations).toEqual([]);
  });

  it('fällt auf, sobald auch nur ein Satz von der veröffentlichten Vorlage abweicht', () => {
    const template = orderTemplate();
    expect(templateDrift(template)).toBeUndefined();
    const nodes = template.setup.flow.nodes.map((node, index) =>
      index === 1 && node.instruction !== undefined
        ? { ...node, instruction: { ...node.instruction, text: `${node.instruction.text} ` } }
        : node,
    );
    const changed = { ...template.setup, flow: { ...template.setup.flow, nodes } };
    expect(templateDrift({ ...template, setup: changed })).toBe('setup');
    expect(templateDrift({ ...template, version: template.version + 1 })).toBe('version');
  });

  it('kennt Ansage, Endknoten und Werkzeuge aus der Vorlage selbst', () => {
    const template = orderTemplate();
    expect(template.greeting).toBe('KI-Assistent von Pizzeria Beispiel. Was darf es sein?');
    const idsOf = (type: string): string[] =>
      template.setup.flow.nodes.filter((n) => n.type === type).map((n) => n.id);
    expect([...template.transferNodeIds]).toEqual(idsOf('transfer_call'));
    expect(template.transferNodeIds.length).toBeGreaterThan(0);
    expect([...template.endNodeIds]).toEqual([...idsOf('end'), ...idsOf('transfer_call')]);
    expect(template.tools.get('create_order')).toEqual(new Set(['quote_id']));
    expect(templates().order.agentModel).toBe('gpt-6.1-terra');
  });

  it('ruft im Fehlerfall nie einen echten Server', () => {
    for (const { setup } of Object.values(templates())) {
      const urls = JSON.stringify(setup).match(/https?:\/\/[^"/]+/g) ?? [];
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) expect(new URL(url).hostname).toMatch(/\.invalid$/);
    }
  });
});
