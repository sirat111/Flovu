import { z } from 'zod';

// Eine Nachbildung der wenigen Anbieter-Wege, die der Prüfstand geht: Vorlage anlegen und zurücklesen, Testfälle
// anlegen, Schwung starten, Ergebnisse lesen. Kein Netz; jede Anfrage wird festgehalten.

const Fields = z.record(z.string(), z.unknown());
type Json = Record<string, unknown>;

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly body: Json;
}

export interface FakeRun extends Json {
  readonly status: string;
  readonly transcript_snapshot?: unknown;
  readonly result_explanation?: string | null;
}

export class FakeRetell {
  readonly requests: FakeRequest[] = [];
  // Was beim Rücklesen am Ablauf anders dasteht als gesendet.
  tamper: Json = {};
  // Ergebnis eines Testfalls; bekommt die Definition, die der Prüfstand angelegt hat.
  outcome: (definition: Json) => FakeRun | undefined = () => ({ status: 'pass' });
  // Wie oft „läuft noch“ kommt, bevor ein Schwung fertig ist.
  pollsUntilDone = 1;
  // Antwortet statt des Normalen, solange etwas zurückkommt.
  intercept: (request: FakeRequest) => Response | undefined = () => undefined;

  readonly #stored = new Map<string, Json>();
  readonly #polls = new Map<string, number>();
  #count = 0;

  readonly fetch: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const body = typeof init?.body === 'string' ? Fields.parse(JSON.parse(init.body)) : {};
    const request = { method: init?.method ?? 'GET', path: url.pathname, body };
    this.requests.push(request);
    return Promise.resolve(this.intercept(request) ?? this.#answer(request, url.searchParams));
  };

  to(path: string): FakeRequest[] {
    return this.requests.filter((request) => request.path.startsWith(path));
  }

  #save(prefix: string, body: Json): string {
    this.#count += 1;
    const id = `${prefix}_${this.#count}`;
    this.#stored.set(id, body);
    return id;
  }

  #answer({ path, body }: FakeRequest, query: URLSearchParams): Response {
    const id = path.split('/').at(-1) ?? '';
    const stored = this.#stored.get(id) ?? {};
    if (path === '/create-conversation-flow') {
      const conversation_flow_id = this.#save('conversation_flow', body);
      return Response.json({ ...body, conversation_flow_id, version: 0 }, { status: 201 });
    }
    if (path === '/create-agent') {
      const agent_id = this.#save('agent', body);
      return Response.json({ ...body, agent_id, version: 0, is_published: false }, { status: 201 });
    }
    if (path.startsWith('/get-agent/')) {
      return Response.json({ ...stored, agent_id: id, version: 0, is_published: false });
    }
    if (path.startsWith('/get-conversation-flow/')) {
      return Response.json({ ...stored, conversation_flow_id: id, version: 0, ...this.tamper });
    }
    if (path === '/create-test-case-definition') {
      const test_case_definition_id = this.#save('test_case', body);
      return Response.json({ ...body, test_case_definition_id }, { status: 201 });
    }
    if (path === '/create-batch-test') {
      const batch = this.#save('test_batch', body);
      return Response.json(
        { test_case_batch_job_id: batch, status: 'in_progress' },
        { status: 201 },
      );
    }
    if (path.startsWith('/get-batch-test/')) {
      const polls = (this.#polls.get(id) ?? 0) + 1;
      this.#polls.set(id, polls);
      const status = polls > this.pollsUntilDone ? 'complete' : 'in_progress';
      return Response.json({ test_case_batch_job_id: id, status });
    }
    if (path.startsWith('/v2/list-test-runs/')) return this.#runs(stored, query);
    return new Response('{}', { status: 404 });
  }

  // Zwei Läufe je Seite, damit das Weiterblättern immer mitgeprüft ist.
  #runs(batch: Json, query: URLSearchParams): Response {
    const ids = z.array(z.string()).parse(batch['test_case_definition_ids']);
    const runs = ids.flatMap((definitionId) => {
      const run = this.outcome(this.#stored.get(definitionId) ?? {});
      const test_case_job_id = `job_${definitionId}`;
      return run === undefined
        ? []
        : [{ test_case_job_id, test_case_definition_id: definitionId, ...run }];
    });
    const from = Number(query.get('pagination_key') ?? '0');
    const has_more = from + 2 < runs.length;
    return Response.json({
      items: runs.slice(from, from + 2),
      has_more,
      ...(has_more ? { pagination_key: String(from + 2) } : {}),
    });
  }
}
