import {
  shouldAutoPublish,
  syncBackoff,
  syncBackoffAfter,
  type AutoPublishInput,
} from '@fluvo/module-voice';
import { describe, expect, it } from 'vitest';

// Die reinen Regeln des Abgleichs: Rückzug nach gescheiterten Versuchen (1, 2, 4, 8, 16 Minuten, nach sechs Versuchen
// aufgegeben; ein Fehler, den Warten nicht behebt, gibt sofort auf) und wann ein Entwurf ohne Befehl veröffentlicht
// werden darf (nur mit Schalter `data_only`, nachdem schon eine Version per Befehl veröffentlicht ist, und nur wenn sich
// gegenüber ihr allein die Namen der Karte geändert haben: gleiche Vorlage, gleicher Rahmen).

describe('syncBackoff', () => {
  it.each([
    [1, 60],
    [2, 120],
    [3, 240],
    [4, 480],
    [5, 960],
  ])('after %i failed attempts it tries again in %i seconds', (attempts, delaySeconds) => {
    expect(syncBackoff(attempts)).toEqual({ next: 'retry', delaySeconds });
  });

  it.each([6, 7, 20])('after %i failed attempts it gives up', (attempts) => {
    expect(syncBackoff(attempts)).toEqual({ next: 'failed' });
  });
});

describe('syncBackoffAfter', () => {
  it.each([
    'setup_rejected',
    'unauthorized',
    'invalid_request',
    'live_flow_shared',
    'not_found',
  ] as const)('gives up at once after %s: waiting does not fix it', (code) => {
    expect(syncBackoffAfter(1, code)).toEqual({ next: 'failed' });
  });

  it.each(['server_error', 'timeout', 'network', 'rate_limited', 'verify_mismatch'] as const)(
    'backs off after %s like every other attempt',
    (code) => {
      expect(syncBackoffAfter(2, code)).toEqual(syncBackoff(2));
    },
  );
});

describe('shouldAutoPublish', () => {
  const FRAME = 'a'.repeat(64);
  const ALLOWED: AutoPublishInput = {
    mode: 'data_only',
    trigger: 'automatic',
    publishedVersion: 0,
    publishedTemplateVersion: 1,
    publishedFrameFingerprint: FRAME,
    rolledBack: false,
    templateVersion: 1,
    frameFingerprint: FRAME,
  };

  it('publishes a data change when every condition holds', () => {
    expect(shouldAutoPublish(ALLOWED)).toBe(true);
  });

  it.each<[string, Partial<AutoPublishInput>]>([
    ['the switch is off', { mode: 'off' }],
    ['no version was ever published by command', { publishedVersion: null }],
    ['no template version is known for the published version', { publishedTemplateVersion: null }],
    ['the template changed since the published version', { templateVersion: 2 }],
    ['no frame is known for the published version', { publishedFrameFingerprint: null }],
    [
      'restaurant name, server or template changed since the published version',
      { frameFingerprint: 'b'.repeat(64) },
    ],
    ['the sync was started by command', { trigger: 'command' }],
    ['a command restored an earlier version', { rolledBack: true }],
  ])('does not publish when %s', (_reason, change) => {
    expect(shouldAutoPublish({ ...ALLOWED, ...change })).toBe(false);
  });
});
