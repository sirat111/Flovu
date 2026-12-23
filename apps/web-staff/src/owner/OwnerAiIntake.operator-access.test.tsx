import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiIntakeApi } from '../api/ai-intake';
import { ACTIVE, fakeAiIntakeApi, NOW, OFF, ok, TZ } from '../ai-intake/ai-intake.test-support';
import { useShellAiIntake } from '../ai-intake/use-shell-ai-intake';
import { TOAST_MS } from '../orders/Toast';
import { OwnerAiIntake } from './OwnerAiIntake';
import {
  allPermissionsBut,
  expectLockedAtPlace,
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  pageReasonDetail,
  LOCK_REASON,
  renderInAnnahme,
  renderLocked,
} from './operator-access.test-support';

// Schalter der KI-Annahme im Betreiber-Zugriff (ADR 0075): Der Stand der KI ist lesbar, „An“ und „Aus“ sind gesperrt
// mit dem Grund, auf der Seite des Inhabers unter dem Seitentitel, in der aufklappbaren Wahl der Annahme direkt darüber.
// Ein Tipp schickt nichts und sagt den Grund an. APIs hereingereicht, Uhr fest, erfundene Testdaten.

function page(api: AiIntakeApi) {
  return (
    <OwnerAiIntake
      api={api}
      connection="online"
      timezone={TZ}
      refreshKey={NOW.toISOString()}
      onSessionExpired={vi.fn()}
      onShowOverview={vi.fn()}
    />
  );
}

// Kopf und aufklappbare Wahl der Annahme, wie die Hülle sie zeigt.
function AnnahmeIntake({ api }: { readonly api: AiIntakeApi }) {
  const { chip, bar } = useShellAiIntake({
    api,
    session: { timezone: TZ, server_time: NOW.toISOString() },
    connection: 'online',
    view: 'overview',
    covered: false,
    onSessionExpired: vi.fn(),
  });
  return (
    <>
      {chip}
      {bar}
    </>
  );
}

function choice(name: 'An' | 'Aus'): HTMLElement {
  const group = screen.getByRole('group', { name: 'KI-Annahme' });
  return within(group).getByRole('button', { name: new RegExp(`^${name} `) });
}

function saidWithReason(): HTMLElement[] {
  return screen.getAllByRole('status').filter((region) => region.textContent.includes(LOCK_REASON));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('KI und Annahmestopp im Betreiber-Zugriff', () => {
  it('zeigt den Stand und sperrt „An“ und „Aus“ mit dem Grund unter dem Seitentitel', async () => {
    renderLocked(page(fakeAiIntakeApi([ok(ACTIVE)])), allPermissionsBut());

    await screen.findByText('KI an', { selector: 'b' });
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');
    expectReasonOnlyUnderTitle();
    expect(pageReasonDetail()).toBe('KI und Annahmestopp kannst du ansehen, aber nicht ändern.');
    expectLockedWithReason(choice('An'));
    expectLockedWithReason(choice('Aus'));
  });

  it('schickt beim Tipp nichts, sagt den Grund an und zeigt ihn kurz als Meldung', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)]);
    renderLocked(page(api), allPermissionsBut());
    await screen.findByText('KI an', { selector: 'b' });
    expect(saidWithReason()).toHaveLength(0);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    fireEvent.click(choice('Aus'));

    expect(api.sets).toEqual([]);
    expect(saidWithReason()).toHaveLength(1);
    const toast = document.querySelector('.toast');
    expect(toast?.textContent).toBe(LOCK_REASON);
    expect(toast?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(document.querySelector('.toast')).toBeNull();
    expect(api.sets).toEqual([]);
  });

  it('sagt auch nach einem gescheiterten Lesen nicht, Ausschalten gehe trotzdem', async () => {
    renderLocked(page(fakeAiIntakeApi([{ status: 'failed' }])), allPermissionsBut());

    await screen.findByText('Der Stand der KI lädt gerade nicht.');

    expect(document.body.textContent).not.toContain('Ausschalten geht trotzdem');
    expectLockedWithReason(choice('Aus'));
  });
});

describe('KI-Wahl der Annahme im Betreiber-Zugriff', () => {
  it('klappt auf, sperrt „An“ und „Aus“ mit Grund und schickt beim Tipp nichts', async () => {
    const api = fakeAiIntakeApi([ok(OFF)]);
    renderInAnnahme(<AnnahmeIntake api={api} />, ['orders', 'receipt']);
    const chip = await screen.findByRole('button', { name: /^KI-Annahme: KI aus/ });
    expect(chip.getAttribute('aria-disabled')).toBeNull();

    fireEvent.click(chip);

    expectLockedAtPlace(choice('An'));
    expectLockedAtPlace(choice('Aus'));
    fireEvent.click(choice('An'));
    expect(api.sets).toEqual([]);
    expect(saidWithReason()).toHaveLength(1);
    expect(document.querySelector('.toast')).toBeNull();
  });
});

describe('KI und Annahmestopp ohne Betreiber-Zugriff', () => {
  it('nennt keinen Grund einer Sperre und schaltet auf Tipp', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF)]);
    render(page(api));
    await screen.findByText('KI an', { selector: 'b' });

    expect(choice('Aus').getAttribute('aria-disabled')).toBeNull();
    expect(choice('Aus').getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(choice('Aus'));

    expect(api.sets).toEqual([false]);
    await screen.findByText('KI aus', { selector: 'b' });
    expect(document.body.textContent).not.toContain(LOCK_REASON);
  });
});
