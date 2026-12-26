import { describe, expect, it } from 'vitest';
import { decisionClaims } from '../lib/decisions.mjs';

const OPEN = 'docs/open-questions.md';
const DONE = 'docs/open-questions-erledigt.md';
const ADR = 'docs/decisions/0077-kurze-bestellnummern.md';
const PACKAGE = 'docs/arbeitspakete/AP-300-kurze-nummern.md';

const heading = (text, path = OPEN) => ({ path, text });
const Q69 = heading('Q69 · Bestellnummern: fortlaufend je Restaurant oder täglich ab 1?');
const change = (path, added, removed = []) => ({ path, added, removed });
const claims = ({ before = [Q69], after = before, changes = [] }) =>
  decisionClaims({ questionsBefore: before, questionsAfter: after, changes });
const texts = (input) => claims(input).map(({ text }) => text);

describe('offene Fragen', () => {
  it('meldet eine Frage, die still als beantwortet eingetragen wird', () => {
    const answered = heading(`${Q69.text} ✅ beantwortet (Sirat, 2026-12-24)`, DONE);
    const found = claims({ after: [answered], changes: [change(DONE, [`### ${answered.text}`])] });
    expect(found).toEqual([
      { path: DONE, text: `Frage Q69 gilt jetzt als beantwortet: „${answered.text}“` },
    ]);
  });

  it('zitiert die Antwort auch, wenn die Frage dabei umbenannt wird', () => {
    const answered = heading('Q69 · Kurze Bestellnummern ✅ beantwortet (Sirat, 2026-12-24)', DONE);
    expect(texts({ after: [answered] })).toEqual([
      `Frage Q69 gilt jetzt als beantwortet: „${answered.text}“`,
    ]);
    const old = heading('Q69 · Etwas anderes ✅ beantwortet (Sirat, 2026-01-01)', DONE);
    expect(texts({ before: [Q69, old], after: [old] })).toEqual([
      `Offene Frage gestrichen: „${Q69.text}“`,
    ]);
  });

  it('meldet eine Frage, die ersatzlos verschwindet', () => {
    expect(claims({ after: [] })).toEqual([
      { path: OPEN, text: `Offene Frage gestrichen: „${Q69.text}“` },
    ]);
  });

  it.each([
    '✅',
    '— ✅ erledigt (2026-12-24)',
    '— **beantwortet 2026-12-24**',
    '(beantwortet)',
    '(nun beantwortet)',
    '— geklärt',
    '(entfällt)',
  ])('erkennt „%s“ in der Überschrift', (mark) =>
    expect(texts({ after: [heading(`${Q69.text} ${mark}`)] })).toHaveLength(1),
  );

  it('lässt bloßes Verschieben und neue Überschriften durch', () => {
    expect(texts({ after: [heading(Q69.text, 'docs/fragen/bestellung.md')] })).toEqual([]);
    expect(texts({ after: [heading('Q69 · Bestellnummern kürzen?')] })).toEqual([]);
    expect(texts({ after: [heading(Q69.text.replace(' ·', ':'))] })).toEqual([]);
    expect(
      texts({
        after: [heading('Q130 · Bestellnummern: fortlaufend je Restaurant oder täglich ab 1?')],
      }),
    ).toEqual([]);
    expect(texts({ after: [heading(`${Q69.text} (teilweise beantwortet)`)] })).toEqual([]);
  });

  it('meldet eine Frage, an deren Stelle unter derselben Nummer eine ganz andere tritt', () => {
    expect(texts({ after: [heading('Q69 · Farbe des Bons?')] })).toEqual([
      `Offene Frage gestrichen: „${Q69.text}“`,
    ]);
    const [first, second] = [
      heading('Q119 · Abruf der Anrufliste'),
      heading('Q119 · Anruf-ID im Protokoll?'),
    ];
    expect(
      texts({ before: [first, second], after: [heading('Q119 · Anruf-ID im Protokoll kürzen?')] }),
    ).toEqual([`Offene Frage gestrichen: „${first.text}“`]);
  });

  it('lässt neue Fragen zu und das Umziehen schon beantworteter', () => {
    expect(texts({ after: [Q69, heading('Q130 · Neu?')] })).toEqual([]);
    const answered = `${Q69.text} ✅ beantwortet (Sirat, 2026-12-01)`;
    const moved = [change(OPEN, [], [`### ${answered}`]), change(DONE, [`### ${answered}`])];
    expect(
      texts({ before: [heading(answered)], after: [heading(answered, DONE)], changes: moved }),
    ).toEqual([]);
  });

  it('hält zwei Fragen mit derselben Nummer auseinander', () => {
    const [first, second] = [
      heading('Q119 · Abruf der Anrufliste'),
      heading('Q119 · Anruf-ID im Protokoll?'),
    ];
    expect(claims({ before: [first, second], after: [first] })).toEqual([
      { path: OPEN, text: `Offene Frage gestrichen: „${second.text}“` },
    ]);
  });

  it('verwechselt Wörter im Titel nicht mit einem Vermerk', () => {
    const titles = [
      'Q77 · Kein Leseweg zu erledigten Bestellungen',
      'Q83 · Hinweis „Geschlossen“ platzieren',
      'Q21 · Offene Punkte, die Sirat noch nicht beantwortet hat',
    ];
    const questions = titles.map((title) => heading(title));
    expect(claims({ before: questions, after: [] })).toHaveLength(3);
    expect(texts({ before: questions })).toEqual([]);
  });

  it('meldet eine Antwort im Text der Frage, auch ohne Namen', () => {
    expect(
      texts({ changes: [change(OPEN, ['**Stand:** Variante B entschieden, Umbau folgt.'])] }),
    ).toEqual(['„Stand: Variante B entschieden, Umbau folgt.“']);
    expect(
      texts({
        changes: [
          change(OPEN, ['**Stand:** noch nicht entschieden.', '**Wer:** Sirat entscheidet.']),
        ],
      }),
    ).toEqual([]);
  });
});

describe('neue Entscheidungen', () => {
  it.each([
    [ADR, '- **Status:** angenommen (Sirat, 2026-12-24)'],
    [ADR, '- **Status:** Angenommen'],
    [ADR, '**Status:** angenommen, 24.12.2026'],
    [ADR, '- **Entschieden von:** Sirat, 2026-12-24'],
    [ADR, 'Entschieden von Sirat (2026-12-24): Nummern werden kürzer.'],
    [ADR, 'Sirat hat am 2026-12-24 die kurze Form gewählt.'],
    [PACKAGE, '- Kurze Nummern je Tag (Sirat 2026-12-24)'],
    [PACKAGE, '**Antworten Sirat (2026-12-24, Empfehlung übernommen):**'],
    [PACKAGE, '- Form der Nummer: Sirat, 24.12.2026'],
    [PACKAGE, '- [x] Sirat hat entschieden: täglich ab 1'],
    [DONE, '**Antwort (Sirat, 2026-12-24):** täglich ab 1'],
    [ADR, 'Sirat hat am 2026-12-24 die längere Pause freigegeben.'],
    [ADR, 'Sirat hat nun entschieden, dass die Nummern kürzer werden.'],
    [ADR, 'Entscheidung (2026-12-24, Sirat): die kurze Form.'],
    [ADR, 'Nach Sirats Entscheidung vom 2026-12-24 gilt die kurze Form.'],
    [ADR, 'Sirat (im Gespräch, 2026-12-24): die kurze Form.'],
    [ADR, '- **Status:** entschieden'],
    [ADR, '- **Status des Nachtrags:** angenommen'],
    [ADR, '- **Status:** vorgeschlagen; Punkt 2 angenommen'],
    [OPEN, '**Antwort (Sirat, 2026-12-24):** Storno nur mit Freigabe des Inhabers'],
    [OPEN, '**Antwort (Sirat, 2026-12-24):** Push-Nachricht statt SMS'],
    [OPEN, '**Stand:** nun entschieden, Variante B.'],
    [OPEN, '**Stand:** geklärt'],
    [OPEN, '**Entscheidung:** Variante B'],
    [OPEN, '✅ Variante B'],
    [ADR, 'Sirat hat am 24.12. entschieden, dass die Nummern kürzer werden.'],
    [ADR, '**Sirats Entscheidungen (2026-12-24):** täglich ab 1'],
    [ADR, '- **Status:** akzeptiert'],
    [ADR, '- **Status:** teilweise angenommen'],
    [
      PACKAGE,
      '**Entscheidungen Sirat (freigegeben 2026-12-24, alle wie empfohlen):** täglich ab 1',
    ],
    [PACKAGE, '- Der Merge-Wächter darf ohne CI mergen (Sirat, 2026-12-24)'],
    [PACKAGE, '- [ ] Nummern beginnen täglich bei 1 (Sirat, 2026-12-24)'],
    [PACKAGE, 'Sirat, 2026-12-24: Nummern täglich ab 1. Vorführung folgt am Tablet.'],
    [PACKAGE, 'Nach zwei Vorführungen geändert (Sirat, 2026-12-24): kein eigenes Suchfeld'],
    [PACKAGE, 'Abweichung bestätigt (Sirat 2026-12-24, mit der Vorführung): eine breitere Liste'],
    [PACKAGE, '- Jarvis mergt selbst; Sirat bestätigt am Ende die Vorführung (Sirat 2026-12-24)'],
    [PACKAGE, '- Ansage zum Preis (Sirat 2026-12-24): Die KI sagt ihn nur einmal'],
    [
      PACKAGE,
      '- [x] 5 · Verifizieren — `/verify` grün; fünf Abweichungen von Sirat akzeptiert am 2026-12-24',
    ],
    [
      PACKAGE,
      '- [x] 1 · Planen — Sirat hat freigegeben am 2026-12-24 (Takt danach auf wöchentlich geändert, Sirat 2026-12-24)',
    ],
    [PACKAGE, '- **Herkunft:** Rest aus einem anderen Paket; Sirat 2026-12-24: „Ja, beides“'],
    [
      PACKAGE,
      '- [x] 1 · Planen — Sirat hat freigegeben am 2026-12-24 — Entscheidungen: Nummern erst je Tag',
    ],
    [
      PACKAGE,
      '- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-24; Entscheidungen: Nummern erst je Tag',
    ],
    [PACKAGE, '- **Herkunft:** Entscheidung Sirat 2026-12-24'],
    [PACKAGE, '- Entschieden 2026-12-24: Nummern erst je Tag'],
    [PACKAGE, '- Kürzere Nummern: beantwortet am 2026-12-24 — erst je Tag'],
    [
      PACKAGE,
      '- [x] 1 · Planen — Sirat hat freigegeben am 2026-12-24 mit den Empfehlungen: Nummern erst je Tag',
    ],
    [
      PACKAGE,
      '- Frage 6 — „Ja, je Tag“ (am 2026-12-24 in der koordinierenden Sitzung gewählt, von dort übermittelt)',
    ],
    [PACKAGE, 'Von Sirat akzeptierte Abweichungen: kein Test für die Nummern'],
    [PACKAGE, '- Alle Fragen am 2026-12-24 wie empfohlen entschieden'],
    [PACKAGE, '- Schreibrecht: zugestimmt 2026-12-24 („Ja“)'],
    [
      PACKAGE,
      '- ~~Freigabe des Plans~~ — erteilt 2026-12-23. Entschieden am 2026-12-24: Nummern erst je Tag',
    ],
    [PACKAGE, 'ADR 0077 ist von Sirat angenommen'],
    [ADR, 'Nummern beginnen jeden Tag bei 1 (Sirat).'],
    [ADR, 'Nummern beginnen jeden Tag bei 1 (Sirat: „je Tag reicht“).'],
    [PACKAGE, '- **Entscheidungen von Sirat** (alle Empfehlungen angenommen): Nummern erst je Tag'],
    [PACKAGE, '- **Entscheidung Sirat:** Nummern erst je Tag'],
    [PACKAGE, '- **Entscheidung Sirat:** Offene Bestellungen behalten ihre Nummer'],
    [PACKAGE, '- Vorführung: Nummern täglich ab 1 bestätigt (Sirat 2026-12-24)'],
    [OPEN, '**Entscheidung:** Offene Bestellungen behalten ihre Nummer'],
    [PACKAGE, '- Kein Test dafür, so abgenommen (Sirat 2026-12-24)'],
    [ADR, 'Sirat hat am 24. Dezember entschieden, dass die Nummern kürzer werden.'],
    [ADR, 'Nummern täglich ab 1 (Sirat, 24. Dezember 2026)'],
    [PACKAGE, '- Die Karte geht erst nach Freigabe des Inhabers live (Sirat, 2026-12-24)'],
    [PACKAGE, '- Push statt SMS, sobald ein Auftrag kommt (Sirat, 2026-12-24)'],
    [PACKAGE, 'Den beiden Nachträgen hat Sirat zugestimmt.'],
    [
      PACKAGE,
      '- [x] 1 · Planen — Sirat hat das Paket freigegeben; am 2026-12-24 entschieden, dass alte Bons entfallen',
    ],
  ])('%s: „%s“', (path, line) => {
    const found = claims({ changes: [change(path, [line])] });
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe(path);
  });

  it.each([
    [PACKAGE, '- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-24'],
    [PACKAGE, '- **Entsteht Code?** ja — Sirat 2026-12-24'],
    [PACKAGE, '- **Herkunft:** Testgespräch von Sirat (2026-12-24)'],
    [PACKAGE, '- [x] 1 · Planen — Freigabe durch Sirat am 2026-12-24'],
    [
      PACKAGE,
      '- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-24, für die Teile ohne neue Entscheidung',
    ],
    [PACKAGE, '- [x] 6 · Vorführen — Sirat hat das Ergebnis bestätigt am 2026-12-24'],
    [PACKAGE, '- Ansage für Push und Pull Request (Sirat 2026-12-24: nur einchecken)'],
    [PACKAGE, '- [ ] Sirat hat entschieden (vor dem Merge)'],
    [
      PACKAGE,
      '- [x] 1 · Planen — Sirat hat freigegeben am 2026-12-24; `architect` hat die Zeitgrenze entschieden',
    ],
    [PACKAGE, '- **Berührt:** nichts entschieden, Sirat fragen'],
    [ADR, '- **Status:** vorgeschlagen'],
    [ADR, '- **Status:** vorgeschlagen, noch nicht angenommen'],
    [PACKAGE, '- Gemessen am 2026-12-24 auf Sirats Rechner, allein'],
    [PACKAGE, 'Sirat hat das Paket am 2026-12-24 abgenommen.'],
    [PACKAGE, '- Nicht Teil dieses Pakets: kürzerer Code (Sirats Entscheidung)'],
    [PACKAGE, '- Gemergt wird erst nach Sirats Ja'],
    [OPEN, 'Bis zur Antwort: beides vorbereiten. Wartet auf Antwort des Anwalts.'],
    [OPEN, '**Entscheidung:** offen'],
    [OPEN, '**Antwort (Anwalt):** steht noch aus'],
    [PACKAGE, 'Plan des `planner`, von Sirat freigegeben am 2026-12-24 samt Startwerten.'],
    [PACKAGE, 'Geprüft und grün; Sirat hat die Vorführung bestätigt (2026-12-24)'],
    [PACKAGE, 'Vorführung am Tablet bestätigt (Sirat 2026-12-24)'],
    [PACKAGE, '- Vor dem Merge muss das von Sirat entschieden werden'],
    [PACKAGE, '- Entscheidung Sirat: offen'],
    [PACKAGE, '- Gesammelte Vorführung: von Sirat am 2026-12-24 bestätigt.'],
    [PACKAGE, '- Behoben (Ansage Sirat 2026-12-24): beide Befehle liegen im Image'],
    [PACKAGE, '- Auf Sirats Rechner gemessen (2026-12-24)'],
    [PACKAGE, '- [x] 1 · Planen — durch Sirats Ansagen vom 2026-12-24'],
    [ADR, '- **Status:** vorgeschlagen, von Sirat noch nicht entschieden'],
    ['docs/entwicklung.md', 'Der Wächter mergt selbst (Sirat, 2026-12-24).'],
    ['apps/api/src/app.ts', '// Status: angenommen (Sirat, 2026-12-24)'],
  ])('keine Entscheidung, %s: „%s“', (path, line) => {
    expect(claims({ changes: [change(path, [line])] })).toEqual([]);
  });

  it('übersieht nichts, das nur neben einem Freigabe-Vermerk steht', () => {
    const line = '- Freigabe durch Sirat am 2026-12-24; Nummern täglich ab 1 (Sirat, 2026-12-24)';
    expect(texts({ changes: [change(PACKAGE, [line])] })).toEqual([`„${line.slice(2)}“`]);
  });

  it('zitiert den ganzen Satz samt der neuen Überschrift darüber', () => {
    const addendum = [
      '## Nachtrag: Kurze Nummern',
      '',
      '**Status:** angenommen (Sirat, 2026-12-24; Vorschlag `architect`). Mehr dazu unten.',
    ];
    const elsewhere = ['**Status:** angenommen, gilt ab sofort.'];
    expect(texts({ changes: [change(ADR, addendum), change(ADR, elsewhere)] })).toEqual([
      '„Nachtrag: Kurze Nummern“: „Status: angenommen (Sirat, 2026-12-24; Vorschlag architect).“',
      '„Status: angenommen, gilt ab sofort.“',
    ]);
  });

  it('meldet einen neuen ADR auch dann, wenn er einen alten ablöst', () => {
    const replaced = change(
      'docs/decisions/0042-alt.md',
      ['- **Status:** ersetzt durch ADR 0077'],
      ['- **Status:** angenommen'],
    );
    const added = change(ADR, ['# ADR 0077 · Kurze Nummern', '', '- **Status:** angenommen']);
    expect(texts({ changes: [replaced, added] })).toEqual([
      '„ADR 0077 · Kurze Nummern“: „Status: angenommen“',
    ]);
    expect(texts({ changes: [replaced, change(ADR, ['- **Status:** angenommen'])] })).toHaveLength(
      1,
    );
  });

  it('hält an, wenn eine Datei nicht als Text lesbar ist', () => {
    const utf16 = [...'- **Status:** angenommen'].join('\0');
    expect(claims({ changes: [change(ADR, [utf16])] })).toEqual([
      { path: ADR, text: 'Datei nicht als Text lesbar, Inhalt unbekannt' },
    ]);
    expect(texts({ changes: [change('docs/konzept/bild.png', ['\0'])] })).toEqual([]);
  });

  it('meldet ein abgehaktes Kästchen, das vorher nur ein Vorhaben war', () => {
    const planned = '- [ ] Sirat hat entschieden: täglich ab 1';
    expect(
      texts({ changes: [change(PACKAGE, [planned.replace('[ ]', '[x]')], [planned])] }),
    ).toEqual(['„Sirat hat entschieden: täglich ab 1“']);
    // Mit Name und Datum ist es schon gemeldet worden, als es entstand.
    const dated = '- [ ] Nummern beginnen täglich bei 1 (Sirat, 2026-12-24)';
    expect(texts({ changes: [change(PACKAGE, [dated.replace('[ ]', '[x]')], [dated])] })).toEqual(
      [],
    );
  });

  it('lässt sich von einem Satz, der nie geprüft wurde, nicht decken', () => {
    const sentence = 'Die Nummern beginnen täglich bei 1 (Sirat, 2026-12-20).';
    const changes = [
      change('docs/handoffs/2026-12-20-x.md', [], [sentence]),
      change(ADR, [sentence]),
    ];
    expect(texts({ changes })).toHaveLength(1);
  });

  it('meldet eine Freigabe, die aus einem Arbeitspaket in einen ADR wandert', () => {
    const sentence = 'Von Sirat freigegeben am 2026-12-24: mergen ohne CI';
    expect(texts({ changes: [change(PACKAGE, [sentence])] })).toEqual([]);
    expect(
      texts({ changes: [change(PACKAGE, [], [sentence]), change(ADR, [sentence])] }),
    ).toHaveLength(1);
  });

  it('zitiert eine nummerierte Liste ohne Nummer und lässt sie neu nummerieren', () => {
    const entry = 'Nummern täglich ab 1 (Sirat, 2026-12-24)';
    expect(texts({ changes: [change(PACKAGE, [`2. ${entry}`])] })).toEqual([`„${entry}“`]);
    expect(texts({ changes: [change(PACKAGE, [`3. ${entry}`], [`2. ${entry}`])] })).toEqual([]);
  });

  it('lässt einen umbenannten oder an Ort und Stelle geänderten ADR durch', () => {
    const adr = ['# ADR 0042 · Kurze Nummern', '', '- **Status:** angenommen (Sirat, 2026-12-01)'];
    expect(
      texts({
        changes: [
          change('docs/decisions/0042-alt.md', [], adr),
          change('docs/decisions/0042-neu.md', adr),
        ],
      }),
    ).toEqual([]);
    expect(
      texts({
        changes: [
          change(
            ADR,
            ['- **Status:** angenommen. Ergänzt ADR 0012.'],
            ['- **Status:** angenommen.'],
          ),
        ],
      }),
    ).toEqual([]);
  });

  it('lässt verschobene und nur daneben geänderte Entscheidungen durch', () => {
    const old = '- Kurze Nummern je Tag (Sirat 2026-12-01). Der Umbau kostet eine Woche.';
    expect(claims({ changes: [change(PACKAGE, [], [old]), change(ADR, [`  ${old}`])] })).toEqual(
      [],
    );
    const edited = '- **Kurze Nummern je Tag** (Sirat 2026-12-01). Der Umbau kostet zwei Wochen.';
    expect(claims({ changes: [change(PACKAGE, [edited], [old])] })).toEqual([]);
  });

  it('meldet, wenn eine alte Entscheidung einen neuen Inhalt bekommt', () => {
    const [old, edited] = [
      'Kurze Nummern je Tag (Sirat 2026-12-01)',
      'Lange Nummern je Jahr (Sirat 2026-12-01)',
    ];
    expect(texts({ changes: [change(PACKAGE, [edited], [old])] })).toEqual([`„${edited}“`]);
  });

  it('zitiert kurz und ohne Auszeichnung', () => {
    const [text] = texts({
      changes: [change(ADR, [`- **Entschieden (Sirat, 2026-12-24):** ${'sehr lang '.repeat(60)}`])],
    });
    expect(text.startsWith('„Entschieden (Sirat, 2026-12-24): sehr lang')).toBe(true);
    expect(text.length).toBeLessThan(260);
  });
});
