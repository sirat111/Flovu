import { describe, expect, it } from 'vitest';
import type { Messages } from '../src/cost.js';
import type { CountedCase } from '../src/release.js';
import {
  runBench,
  type BenchPlan,
  type BenchResult,
  type SimulatedRun,
  type SimulationProvider,
  type SimulationRequest,
} from '../src/run-bench.js';

// Eine Simulation kostet hier höchstens 100 und gewöhnlich 10.
const MAX = 100;
const USUAL = 10;
const costs = {
  maxMicroUsd: MAX,
  usualMicroUsd: USUAL,
  ofRun: (messages: Messages | undefined) => (messages === undefined ? MAX : messages.agent),
};
const benchCase = (id: string, over: Partial<CountedCase> = {}): CountedCase => ({
  id,
  kind: 'other',
  priority: 1,
  counts: true,
  ...over,
});

type Answer = Partial<SimulatedRun> | undefined;
function fakeProvider(answer: (request: SimulationRequest) => Answer = () => ({})) {
  const batches: SimulationRequest[][] = [];
  const provider: SimulationProvider = {
    prepare: () => Promise.resolve({ ok: true, uploaded: ['Bestell-Agent agent_1'] }),
    confirm: () => Promise.resolve({ ok: true }),
    simulate: (requests) => {
      batches.push([...requests]);
      const runs = requests.flatMap((request): SimulatedRun[] => {
        const given = answer(request);
        return given === undefined
          ? []
          : [
              {
                ...request,
                passed: true,
                reasons: [],
                benchFault: false,
                messages: { agent: USUAL, caller: 0, historyChars: 0 },
                ...given,
              },
            ];
      });
      return Promise.resolve({ ok: true, runs });
    },
  };
  return { provider, batches, started: () => batches.flat() };
}
const plan = (over: Partial<BenchPlan> = {}): BenchPlan => ({
  cases: [
    benchCase('V1'),
    benchCase('V2'),
    benchCase('V3', { kind: 'money' }),
    benchCase('V4', { kind: 'data' }),
  ],
  rounds: 3,
  filtered: false,
  allRounds: false,
  ...over,
});
const never = { aborted: false };

describe('Obergrenze', () => {
  it.each([undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.5])(
    'startet ohne gültige Obergrenze nichts (%s)',
    async (maxMicroUsd) => {
      const { provider, started } = fakeProvider();
      const result = await runBench(plan(), provider, costs, { maxMicroUsd, signal: never });
      expect(result.stopped).toBe('no_budget');
      expect(started()).toEqual([]);
      expect(result.release.released).toBe(false);
    },
  );

  it('startet nicht, wenn schon eine einzige Simulation sie überschreiten könnte', async () => {
    const { provider, started } = fakeProvider();
    const result = await runBench(plan(), provider, costs, { maxMicroUsd: MAX - 1, signal: never });
    expect(result.stopped).toBe('budget');
    expect(started()).toEqual([]);
  });

  it('hört auf, bevor sie überschritten werden kann, auch wenn jede Simulation das Höchste kostet', async () => {
    const { provider, started } = fakeProvider(() => ({ messages: undefined }));
    const result = await runBench(plan(), provider, costs, { maxMicroUsd: 550, signal: never });
    expect(started()).toHaveLength(5);
    expect(result.spentMicroUsd).toBe(500);
    expect(result.stopped).toBe('budget');
  });

  it('startet in einem Schwung nie mehr, als der Rest im schlimmsten Fall trägt', async () => {
    const { provider, batches } = fakeProvider();
    await runBench(plan(), provider, costs, { maxMicroUsd: 320, signal: never });
    let spent = 0;
    for (const batch of batches) {
      expect(spent + batch.length * MAX).toBeLessThanOrEqual(320);
      spent += batch.length * USUAL;
    }
    expect(batches.flat()).toHaveLength(12);
  });

  it('rechnet weiter mit der teuersten Simulation, die es schon gab, wenn die Schätzung zu niedrig war', async () => {
    const { provider, batches } = fakeProvider(() => ({
      messages: { agent: 3 * MAX, caller: 0, historyChars: 0 },
    }));
    const result = await runBench(plan(), provider, costs, { maxMicroUsd: 1_000, signal: never });
    // Nach der Probe sind 700 übrig: Das trägt zwei zu je 300, nicht sieben zu je 100.
    expect(batches.map((batch) => batch.length)).toEqual([1, 2]);
    expect(result).toMatchObject({ stopped: 'budget', spentMicroUsd: 900 });
  });

  it('bucht eine Simulation ohne Ergebnis mit dem Höchsten', async () => {
    const { provider } = fakeProvider((request) => (request.caseId === 'V2' ? undefined : {}));
    const result = await runBench(plan({ rounds: 1 }), provider, costs, {
      maxMicroUsd: 10_000,
      signal: never,
    });
    expect(result.spentMicroUsd).toBe(3 * USUAL + MAX);
    // War schon eine teurer als geschätzt, ist das Höchste ihre Summe.
    const { provider: dear } = fakeProvider(({ caseId }) =>
      caseId === 'V1'
        ? { messages: { agent: 3 * MAX, caller: 0, historyChars: 0 } }
        : caseId === 'V2'
          ? undefined
          : caseId === 'V3'
            ? { messages: undefined }
            : {},
    );
    const costly = await runBench(plan({ rounds: 1 }), dear, costs, {
      maxMicroUsd: 10_000,
      signal: never,
    });
    expect(costly.spentMicroUsd).toBe(3 * (3 * MAX) + USUAL);
  });
});

describe('Lauf und Abbruch', () => {
  const run = (over: Partial<BenchPlan>, provider: SimulationProvider, signal = never) =>
    runBench(plan(over), provider, costs, { maxMicroUsd: 100_000, signal });

  it('fährt jeden zählenden Fall in jedem der drei Läufe genau einmal', async () => {
    const { provider, started } = fakeProvider();
    const result = await run({}, provider);
    const names = started().map((r) => `${r.caseId}/${r.round}`);
    expect(new Set(names).size).toBe(12);
    expect(names).toHaveLength(12);
    expect(result).toMatchObject({ stopped: undefined, release: { released: true, percent: 100 } });
  });

  it('startet keine Fälle, die auf eine Entscheidung warten', async () => {
    const { provider, started } = fakeProvider();
    const cases = [benchCase('V1'), benchCase('V10a', { counts: false })];
    await run({ cases, allRounds: true }, provider);
    expect(started().map((r) => r.caseId)).toEqual(['V1', 'V1', 'V1']);
  });

  it('beginnt mit einer einzelnen Probe und hört auf, wenn der Prüfstand selbst nicht stimmt', async () => {
    const { provider, batches } = fakeProvider(() => ({ passed: false, benchFault: true }));
    const result = await run({}, provider);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
    expect(result.stopped).toBe('probe_failed');
    expect(result.release).toMatchObject({ released: false, percent: 0 });
  });

  it('läuft weiter, wenn die Probe nur an der KI scheitert', async () => {
    const { provider, started } = fakeProvider((r) => ({ passed: r.caseId !== 'V1' }));
    await run({ allRounds: true }, provider);
    expect(started()).toHaveLength(12);
  });

  it('hört auf, wenn der Anbieter ausfällt; Ungelaufenes zählt nicht als bestanden', async () => {
    const good = fakeProvider();
    let calls = 0;
    const provider: SimulationProvider = {
      ...good.provider,
      simulate: (requests) => {
        calls += 1;
        return calls > 1
          ? Promise.resolve({ ok: false, reason: 'timeout' })
          : good.provider.simulate(requests);
      },
    };
    const result = await run({}, provider);
    expect(result.stopped).toBe('provider_failed');
    expect(result.release).toMatchObject({ released: false, percent: 8 });
    // Ob der Anbieter die Simulationen des gescheiterten Schwungs berechnet, ist offen.
    expect(result.spentMicroUsd).toBeGreaterThan(USUAL);
  });

  it('bucht nichts für einen Schwung, der sicher nicht gestartet ist', async () => {
    const provider: SimulationProvider = {
      ...fakeProvider().provider,
      simulate: () => Promise.resolve({ ok: false, reason: 'abgelehnt', unstarted: true }),
    };
    expect(await run({}, provider)).toMatchObject({ stopped: 'provider_failed', spentMicroUsd: 0 });
  });

  it('meldet einen Wurf des Anbieters als Ausfall, statt ein halbes Ergebnis zu verlieren', async () => {
    const provider: SimulationProvider = {
      ...fakeProvider().provider,
      simulate: () => Promise.reject(new Error('kaputt')),
    };
    const result = await run({}, provider);
    expect(result).toMatchObject({ stopped: 'provider_failed', release: { released: false } });
  });

  it('startet keine Simulation, wenn die hochgeladene Vorlage nicht die erwartete ist', async () => {
    const { provider, started } = fakeProvider();
    const refused: SimulationProvider = {
      ...provider,
      prepare: () =>
        Promise.resolve({ ok: false, reason: 'verify_mismatch', uploaded: ['Agent agent_1'] }),
    };
    const result = await run({}, refused);
    // Was schon angelegt ist, muss jemand aufräumen können.
    expect(result.uploaded).toEqual(['Agent agent_1']);
    expect(result).toMatchObject({ stopped: 'template_not_ready', spentMicroUsd: 0 });
    expect(result.detail).toBe('verify_mismatch');
    expect(started()).toEqual([]);
  });

  it('startet nach dem Abbruch durch den Menschen nichts mehr', async () => {
    const signal = { aborted: false };
    const { provider, batches } = fakeProvider(() => {
      signal.aborted = true;
      return {};
    });
    const result = await run({}, provider, signal);
    expect(batches).toHaveLength(1);
    expect(result).toMatchObject({ stopped: 'cancelled', release: { released: false } });
  });

  it('spart die übrigen Läufe, wenn die Freigabe nach einem Lauf nicht mehr erreichbar ist', async () => {
    const cases = [benchCase('V1', { kind: 'data' }), benchCase('G1', { kind: 'money' })];
    const failing = fakeProvider((r) => ({ passed: r.caseId !== 'G1' }));
    const result = await run({ cases }, failing.provider);
    expect(failing.started()).toHaveLength(2);
    expect(result.stopped).toBe('release_impossible');
    const all = fakeProvider((r) => ({ passed: r.caseId !== 'G1' }));
    await run({ cases, allRounds: true }, all.provider);
    expect(all.started()).toHaveLength(6);
  });

  it('fährt eine Auswahl ganz zu Ende: Eine Freigabe war mit ihr nie zu holen', async () => {
    const { provider, started } = fakeProvider(() => ({ passed: false }));
    const result = await run({ cases: [benchCase('V1')], filtered: true }, provider);
    expect(started()).toHaveLength(3);
    expect(result).toMatchObject({ stopped: undefined, release: { released: false } });
  });

  it('behält, was vor dem Ausfall fertig wurde, und bucht das Übrige mit dem Höchsten', async () => {
    const good = fakeProvider();
    const provider: SimulationProvider = {
      ...good.provider,
      simulate: async (requests) => {
        const answer = await good.provider.simulate(requests);
        if (requests.length === 1 || !answer.ok) return answer;
        return { ok: false, reason: 'timeout', runs: answer.runs.slice(0, 1) };
      },
    };
    const result = await run({}, provider);
    expect(result).toMatchObject({ stopped: 'provider_failed', detail: 'timeout' });
    expect(result.runs).toHaveLength(2);
    expect(result.spentMicroUsd).toBe(2 * USUAL + 2 * MAX);
  });

  it('wertet zwei Ergebnisse zu einer Simulation, wenn eines durchfällt, als durchgefallen', async () => {
    for (const verdicts of [
      [true, false],
      [false, true],
    ]) {
      const good = fakeProvider();
      const provider: SimulationProvider = {
        ...good.provider,
        simulate: async (requests) => {
          const answer = await good.provider.simulate(requests);
          if (!answer.ok) return answer;
          const runs = answer.runs.flatMap((r) =>
            r.caseId === 'V3' ? verdicts.map((passed) => ({ ...r, passed })) : [r],
          );
          return { ok: true, runs };
        },
      };
      const result = await run({ rounds: 1 }, provider);
      expect(result.release.cases.find((c) => c.id === 'V3')).toMatchObject({ passedRounds: 0 });
      // Bezahlt wären beide.
      expect(result.spentMicroUsd).toBe(5 * USUAL);
    }
  });

  it('nennt nach jedem Schwung den Stand, der nie schon eine Freigabe ist', async () => {
    const { provider, batches } = fakeProvider();
    const seen: BenchResult[] = [];
    const result = await runBench(plan(), provider, costs, {
      maxMicroUsd: 100_000,
      signal: never,
      onBatch: (soFar) => seen.push(soFar),
    });
    expect(seen).toHaveLength(batches.length);
    expect(seen.map((soFar) => soFar.runs.length)).toEqual([1, 4, 8, 12]);
    for (const soFar of seen) {
      expect(soFar).toMatchObject({ stopped: 'unfinished', release: { released: false } });
    }
    expect(result.release.released).toBe(true);
  });

  it('ist abgebrochen nie bestanden, auch wenn nur unwichtige Fälle fehlen, und behält den Grund', async () => {
    // Mehr Fälle, als in einen Schwung passen; hinten stehen nur unwichtige.
    const late = Array.from({ length: 20 }, (_v, i) => benchCase(`Z${i + 1}`, { priority: 3 }));
    const signal = { aborted: false };
    const { provider } = fakeProvider(({ round }) => {
      signal.aborted = round === 3;
      return {};
    });
    const result = await run({ cases: [...plan().cases, ...late] }, provider, signal);
    expect(result.runs).toHaveLength(68);
    expect(result).toMatchObject({
      stopped: 'cancelled',
      release: { released: false, percent: 100 },
    });
  });

  it('gibt nicht frei, wenn die Vorlage beim Anbieter nach dem Lauf eine andere ist', async () => {
    const { provider } = fakeProvider();
    const changed: SimulationProvider = {
      ...provider,
      confirm: () => Promise.resolve({ ok: false, reason: 'verify_mismatch' }),
    };
    const result = await run({}, changed);
    expect(result).toMatchObject({
      stopped: 'template_changed',
      detail: 'verify_mismatch',
      release: { released: false, percent: 100 },
    });
    const throwing: SimulationProvider = {
      ...provider,
      confirm: () => Promise.reject(new Error('kaputt')),
    };
    expect(await run({}, throwing)).toMatchObject({ release: { released: false } });
  });

  it('nennt, was beim Anbieter angelegt wurde, auch wenn der Lauf vorzeitig endet', async () => {
    const { provider } = fakeProvider(() => ({ passed: false, benchFault: true }));
    expect((await run({}, provider)).uploaded).toEqual(['Bestell-Agent agent_1']);
  });

  it('nimmt kein Ergebnis an, das niemand angefordert hat', async () => {
    const { provider } = fakeProvider((r) => (r.caseId === 'V1' ? { caseId: 'V2' } : {}));
    const result = await run({ rounds: 1 }, provider);
    expect(result.release.cases.find((c) => c.id === 'V1')).toMatchObject({ passedRounds: 0 });
  });
});
