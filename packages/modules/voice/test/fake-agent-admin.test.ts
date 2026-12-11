import { RETELL_TEMPLATE_VERSION, type VoiceAgentRef } from '@fluvo/module-voice';
import { createFakeAgentAdmin, type FakeAgentAdmin } from '@fluvo/module-voice/testing';
import type { AgentSpec } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { specWith } from './helpers/retell-setup.js';

// Die Attrappe des Anbieters hält dieselben Regeln ein wie der Adapter: Prüfliste vor jedem Senden, Versionen wie bei
// Retell (Anlegen gibt Entwurf 0, nach dem Veröffentlichen entsteht ein neuer Entwurf), Gegenprobe gegen den
// geschriebenen Stand. Sie schreibt jeden Aufruf mit, spielt Fehler je Aufruf ein, lässt einen Haken während eines
// Aufrufs laufen und fragt bei jedem Aufruf einen Prüfer, ob gerade eine Datenbank-Transaktion offen ist. Erfundene Namen.

const RENAMED = specWith({
  menu_names: ['Cola Probe (erfunden)', 'Pizza Neu (erfunden)', 'Pizza Probe (erfunden)'],
});
// Ein Wert des Prüfstands im Namen: Die Prüfliste lehnt diese Einrichtung ab.
const REJECTED = specWith({ restaurant_name: 'Pizzeria Testa' });

async function created(
  admin: FakeAgentAdmin,
  spec: AgentSpec = specWith(),
): Promise<VoiceAgentRef> {
  const result = await admin.createAgent(spec);
  if (!result.ok) throw new Error(`Testaufbau: Anlegen scheiterte mit ${result.error}`);
  return { agentId: result.agentId, flowId: result.flowId };
}

describe('createFakeAgentAdmin', () => {
  it('stands for the Retell adapter of the current template', () => {
    const admin = createFakeAgentAdmin();
    expect(admin.provider).toBe('retell');
    expect(admin.templateVersion).toBe(RETELL_TEMPLATE_VERSION);
  });

  it('creates a draft 0 with ids in the provider format', async () => {
    const admin = createFakeAgentAdmin();
    const result = await admin.createAgent(specWith());
    expect(result).toEqual({
      ok: true,
      agentId: expect.stringMatching(/^[A-Za-z0-9_-]{1,128}$/),
      flowId: expect.stringMatching(/^[A-Za-z0-9_-]{1,128}$/),
      draftVersion: 0,
    });
    if (!result.ok) return;
    expect(admin.agent(result.agentId)).toMatchObject({
      flowId: result.flowId,
      latestVersion: 0,
      publishedVersions: [],
    });
  });

  it('runs the checklist before sending, like the adapter, and keeps nothing it rejects', async () => {
    const admin = createFakeAgentAdmin();
    expect(await admin.createAgent(REJECTED)).toEqual({ ok: false, error: 'setup_rejected' });

    const ref = await created(admin);
    expect(await admin.writeDraft(ref, REJECTED)).toEqual({ ok: false, error: 'setup_rejected' });
    expect(admin.agent(ref.agentId)?.specs.get(0)).toEqual(specWith());
  });

  it('follows the versions of the provider: a write after a publish opens a new draft', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    expect(await admin.writeDraft(ref, RENAMED)).toEqual({ ok: true, draftVersion: 0 });
    expect(await admin.publish(ref, 0)).toEqual({ ok: true, publishedVersion: 0 });
    expect(await admin.writeDraft(ref, specWith())).toEqual({ ok: true, draftVersion: 1 });
    expect(admin.agent(ref.agentId)).toMatchObject({ latestVersion: 1, publishedVersions: [0] });
    expect(admin.agent(ref.agentId)?.specs.get(0)).toEqual(RENAMED);
    expect(admin.agent(ref.agentId)?.specs.get(1)).toEqual(specWith());
  });

  it('reads back against what was written to that version', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    expect(await admin.readBack(ref, 0, specWith())).toEqual({ ok: true });
    expect(await admin.readBack(ref, 0, RENAMED)).toEqual({ ok: false, error: 'verify_mismatch' });
  });

  it('an unknown agent or version is not found', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    const unknown = { ...ref, agentId: 'agent_unbekannt' };
    expect(await admin.writeDraft(unknown, specWith())).toEqual({ ok: false, error: 'not_found' });
    expect(await admin.publish(unknown, 0)).toEqual({ ok: false, error: 'not_found' });
    expect(await admin.publish(ref, 7)).toEqual({ ok: false, error: 'not_found' });
    expect(await admin.readBack(ref, 7, specWith())).toEqual({ ok: false, error: 'not_found' });
  });

  it('fails exactly the next call of a method with the error played in, in order', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    admin.failNext('writeDraft', 'rate_limited');
    admin.failNext('writeDraft', 'server_error');
    expect(await admin.readBack(ref, 0, specWith())).toEqual({ ok: true });
    expect(await admin.writeDraft(ref, RENAMED)).toEqual({ ok: false, error: 'rate_limited' });
    expect(await admin.writeDraft(ref, RENAMED)).toEqual({ ok: false, error: 'server_error' });
    expect(await admin.writeDraft(ref, RENAMED)).toEqual({ ok: true, draftVersion: 0 });
    // Ein eingespielter Fehler schreibt nichts.
    expect(admin.agent(ref.agentId)?.specs.get(0)).toEqual(RENAMED);
  });

  it('a failure played in can carry the HTTP status of the provider', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    admin.failNext('publish', 'invalid_request', { httpStatus: 400 });
    expect(await admin.publish(ref, 0)).toEqual({
      ok: false,
      error: 'invalid_request',
      httpStatus: 400,
    });
  });

  it('like the adapter, an unclear failure of a create or a publish is uncertain, a write is never', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    admin.failNext('publish', 'server_error');
    expect(await admin.publish(ref, 0)).toEqual({
      ok: false,
      error: 'server_error',
      uncertain: true,
    });
    admin.failNext('createAgent', 'network');
    expect(await admin.createAgent(specWith())).toEqual({
      ok: false,
      error: 'network',
      uncertain: true,
    });
    admin.failNext('writeDraft', 'timeout');
    expect(await admin.writeDraft(ref, RENAMED)).toEqual({ ok: false, error: 'timeout' });
  });

  it('a write that fails after the flow was written leaves the draft half written', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    admin.failNext('writeDraft', 'server_error', { takesEffect: 'flow_only' });
    expect(await admin.writeDraft(ref, RENAMED)).toEqual({ ok: false, error: 'server_error' });
    expect(admin.agent(ref.agentId)?.flowSpecs.get(0)).toEqual(RENAMED);
    expect(admin.agent(ref.agentId)?.specs.get(0)).toEqual(specWith());
    // Weder der alte noch der neue Stand liest sich zurück.
    expect(await admin.readBack(ref, 0, specWith())).toEqual({
      ok: false,
      error: 'verify_mismatch',
    });
    expect(await admin.readBack(ref, 0, RENAMED)).toEqual({ ok: false, error: 'verify_mismatch' });
  });

  it('a publish whose answer is lost is still published at the provider', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    admin.failNext('publish', 'timeout', { takesEffect: true });
    expect(await admin.publish(ref, 0)).toEqual({ ok: false, error: 'timeout', uncertain: true });
    expect(admin.agent(ref.agentId)?.publishedVersions).toEqual([0]);
  });

  it('a create whose answer is lost leaves the agent at the provider and names it', async () => {
    const admin = createFakeAgentAdmin();
    admin.failNext('createAgent', 'timeout', { takesEffect: true });
    const result = await admin.createAgent(specWith());
    expect(result).toEqual({
      ok: false,
      error: 'timeout',
      uncertain: true,
      leftovers: { flowId: expect.any(String), agentId: expect.any(String) },
    });
    if (result.ok || result.leftovers?.agentId === undefined) return;
    expect(admin.agent(result.leftovers.agentId)).toMatchObject({
      flowId: result.leftovers.flowId,
    });
  });

  it('a create that fails creates nothing', async () => {
    const admin = createFakeAgentAdmin();
    admin.failNext('createAgent', 'invalid_request');
    expect(await admin.createAgent(specWith())).toEqual({ ok: false, error: 'invalid_request' });
    expect(admin.calls).toEqual([
      {
        method: 'createAgent',
        agentId: null,
        spec: specWith(),
        version: null,
        inTransaction: false,
      },
    ]);
  });

  it('runs a hook once while the call is still open', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    const order: string[] = [];
    admin.duringNext('writeDraft', async () => {
      order.push('hook');
    });
    const first = admin.writeDraft(ref, RENAMED).then((result) => {
      order.push('first answered');
      return result;
    });
    expect(await first).toEqual({ ok: true, draftVersion: 0 });
    await admin.writeDraft(ref, specWith());
    expect(order).toEqual(['hook', 'first answered']);
  });

  it('records every call with agent, spec, version and the answer of the probe', async () => {
    let open = false;
    const admin = createFakeAgentAdmin({ inTransaction: async () => open });
    const ref = await created(admin);
    open = true;
    await admin.writeDraft(ref, RENAMED);
    open = false;
    await admin.publish(ref, 0);
    await admin.readBack(ref, 0, RENAMED);
    expect(admin.calls).toEqual([
      {
        method: 'createAgent',
        agentId: ref.agentId,
        spec: specWith(),
        version: null,
        inTransaction: false,
      },
      {
        method: 'writeDraft',
        agentId: ref.agentId,
        spec: RENAMED,
        version: null,
        inTransaction: true,
      },
      { method: 'publish', agentId: ref.agentId, spec: null, version: 0, inTransaction: false },
      { method: 'readBack', agentId: ref.agentId, spec: RENAMED, version: 0, inTransaction: false },
    ]);
  });
});

describe('createFakeAgentAdmin: live check', () => {
  async function published(admin: FakeAgentAdmin): Promise<VoiceAgentRef> {
    const ref = await created(admin);
    await admin.publish(ref, 0);
    return ref;
  }

  it('the published version as written is ok and recorded as checkLive', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await published(admin);
    expect(await admin.checkLive(ref, 0, specWith())).toEqual({ ok: true });
    expect(admin.calls.at(-1)).toEqual({
      method: 'checkLive',
      agentId: ref.agentId,
      spec: specWith(),
      version: 0,
      inTransaction: false,
    });
  });

  it('a version changed by hand is a mismatch', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await published(admin);
    admin.tamper(ref.agentId, 0, RENAMED);
    expect(await admin.checkLive(ref, 0, specWith())).toEqual({
      ok: false,
      error: 'verify_mismatch',
    });
  });

  it('a newer version published past fluvo is foreign_publish', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await published(admin);
    admin.publishForeign(ref.agentId);
    expect(admin.agent(ref.agentId)?.publishedVersions).toEqual([0, 1]);
    expect(await admin.checkLive(ref, 0, specWith())).toEqual({
      ok: false,
      error: 'foreign_publish',
    });
  });

  it('an unpublished version is foreign_publish, an unknown agent not_found', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await created(admin);
    expect(await admin.checkLive(ref, 0, specWith())).toEqual({
      ok: false,
      error: 'foreign_publish',
    });
    expect(await admin.checkLive({ ...ref, agentId: 'agent_unbekannt' }, 0, specWith())).toEqual({
      ok: false,
      error: 'not_found',
    });
  });

  it('plays in a failure and runs a hook during the check', async () => {
    const admin = createFakeAgentAdmin();
    const ref = await published(admin);
    let ran = false;
    admin.duringNext('checkLive', async () => {
      ran = true;
    });
    admin.failNext('checkLive', 'rate_limited', { httpStatus: 429 });
    expect(await admin.checkLive(ref, 0, specWith())).toEqual({
      ok: false,
      error: 'rate_limited',
      httpStatus: 429,
    });
    expect(ran).toBe(true);
    expect(await admin.checkLive(ref, 0, specWith())).toEqual({ ok: true });
  });
});
