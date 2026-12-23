import { collectMenuNames, importPlanMenuNames } from '@fluvo/core';
import { AgentSpecSchema, MenuNamesSchema, type RawMenuName } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { templatePlan } from './helpers/menu-import-template.js';

// Die Namensliste der Karte, rein: Gleiche Namen (ohne Groß/klein und überzählige Leerzeichen) werden ein Eintrag mit
// allen Arten, die Reihenfolge folgt dem Vergleichsschlüssel und hängt nicht von der Eingabe ab. Aus einem Import-Plan
// kommen die Namen von Gerichten, Größen, Wahlen, Extras und Kategorien, nicht die von Gruppen und Zutaten. Von gleichen
// Namen bleibt die Schreibweise, die nach Zeichencode zuerst kommt („Oliven“ vor „oliven“). Erfundene Namen.

const RAW: readonly RawMenuName[] = [
  { kind: 'item', name: 'Pizza Probe (erfunden)' },
  { kind: 'extra', name: 'Oliven (erfunden)' },
  { kind: 'size', name: 'groß' },
  { kind: 'extra', name: 'Oliven (erfunden)' },
  { kind: 'choice', name: 'oliven  (erfunden) ' },
  { kind: 'combo', name: 'Abend-Kombi (erfunden)' },
  { kind: 'size', name: 'klein' },
];

describe('collectMenuNames', () => {
  it('merges equal names into one entry with every kind, in the fixed order of kinds', () => {
    expect(collectMenuNames(RAW)).toEqual([
      { name: 'Abend-Kombi (erfunden)', kinds: ['combo'] },
      { name: 'groß', kinds: ['size'] },
      { name: 'klein', kinds: ['size'] },
      { name: 'Oliven (erfunden)', kinds: ['choice', 'extra'] },
      { name: 'Pizza Probe (erfunden)', kinds: ['item'] },
    ]);
  });

  it('returns the same list for the same names in any order', () => {
    const forward = collectMenuNames(RAW);
    expect(collectMenuNames([...RAW].reverse())).toEqual(forward);
    expect(collectMenuNames([...RAW.slice(3), ...RAW.slice(0, 3)])).toEqual(forward);
  });

  it('keeps one spelling of a merged name whatever came first', () => {
    const lower: RawMenuName = { kind: 'item', name: 'pizza probe (erfunden)' };
    const upper: RawMenuName = { kind: 'extra', name: 'Pizza Probe (erfunden)' };
    const one = collectMenuNames([lower, upper]);
    expect(one).toHaveLength(1);
    expect(collectMenuNames([upper, lower])).toEqual(one);
    expect(one[0]?.kinds).toEqual(['item', 'extra']);
  });

  it('writes a name without surplus spaces', () => {
    expect(collectMenuNames([{ kind: 'item', name: '  Pizza   Probe (erfunden) ' }])).toEqual([
      { name: 'Pizza Probe (erfunden)', kinds: ['item'] },
    ]);
  });

  it('returns only names and kinds', () => {
    const names = collectMenuNames(RAW);
    expect(MenuNamesSchema.parse(names)).toEqual(names);
    for (const entry of names) expect(Object.keys(entry).sort()).toEqual(['kinds', 'name']);
  });

  // Aus kopierten PDF-Karten kommen Silbentrennstriche und Zeichen ohne Breite mit; man hört sie nicht.
  it('drops invisible characters, merges what is then equal and leaves out names that were only invisible', () => {
    const names = collectMenuNames([
      { kind: 'item', name: 'Pizza­ Probe (erfunden)' },
      { kind: 'extra', name: 'Pizza Probe​ (erfunden)' },
      { kind: 'item', name: '﻿Oliven⁠ (erfunden)' },
      { kind: 'item', name: '​­' },
    ]);
    expect(names).toEqual([
      { name: 'Oliven (erfunden)', kinds: ['item'] },
      { name: 'Pizza Probe (erfunden)', kinds: ['item', 'extra'] },
    ]);
    expect(
      AgentSpecSchema.shape.menu_names.safeParse(names.map((entry) => entry.name)).success,
    ).toBe(true);
  });

  it('drops an accent that would start a name after leading spaces', () => {
    const names = collectMenuNames([
      { kind: 'item', name: ' ́Pizza Akzent (erfunden)' },
      { kind: 'extra', name: ' ​ ́Oliven (erfunden)' },
    ]);
    expect(names.map((entry) => entry.name)).toEqual([
      'Oliven (erfunden)',
      'Pizza Akzent (erfunden)',
    ]);
    expect(
      AgentSpecSchema.shape.menu_names.safeParse(names.map((entry) => entry.name)).success,
    ).toBe(true);
  });

  it('returns an empty list for an empty menu', () => {
    expect(collectMenuNames([])).toEqual([]);
  });
});

describe('importPlanMenuNames', () => {
  // Die Vorlage im Repo: drei Kategorien, sechs Gerichte, vier Größen, zwei Wahlgruppen mit fünf Wahlen und drei
  // Extras, die an mehreren Gerichten hängen.
  it('lists the names of dishes, sizes, choices and extras of the template', () => {
    const names = collectMenuNames(importPlanMenuNames(templatePlan()));
    const byKind = (kind: string) =>
      names.filter((entry) => entry.kinds.some((k) => k === kind)).map((entry) => entry.name);
    expect(byKind('item').sort()).toEqual(
      [
        'Nudeln Testpizzeria',
        'Pizza Testpizzeria Klein',
        'Pizza Testpizzeria Margherita',
        'Pizza Testpizzeria Salami',
        'Testlimonade',
        'Testwasser',
      ].sort(),
    );
    expect(byKind('size').sort()).toEqual(['0,33 l', '1,0 l', '26 cm', '32 cm'].sort());
    expect(byKind('choice').sort()).toEqual(
      ['Arrabbiata', 'Penne', 'Spaghetti', 'Tomate', 'Vollkorn-Penne'].sort(),
    );
    expect(byKind('extra').sort()).toEqual(['Extra Käse', 'Oliven', 'Peperoni'].sort());
    expect(byKind('combo')).toEqual([]);
    expect(names).toHaveLength(21);
  });

  it('lists the kinds of the menu, which a guest says along with the dish', () => {
    const names = collectMenuNames(importPlanMenuNames(templatePlan()));
    for (const name of ['Pizza', 'Nudeln', 'Getränke']) {
      expect(names).toContainEqual({ name, kinds: ['category'] });
    }
  });

  it('leaves out choice groups and ingredients', () => {
    const names = collectMenuNames(importPlanMenuNames(templatePlan())).map((e) => e.name);
    for (const absent of ['Nudelsorte', 'Soße', 'Mozzarella']) {
      expect(names).not.toContain(absent);
    }
  });

  it('carries no price, allergen or item number of the plan', () => {
    const raw = importPlanMenuNames(templatePlan());
    for (const entry of raw) expect(Object.keys(entry).sort()).toEqual(['kind', 'name']);
  });
});
