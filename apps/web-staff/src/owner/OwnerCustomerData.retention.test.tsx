import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RetentionSettings } from '@fluvo/schemas';
import type { OwnerCustomerDataApi } from '../api/owner-customer-data';
import type {
  OwnerRetentionApi,
  ReadRetentionOutcome,
  SaveRetentionOutcome,
} from '../api/owner-retention';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerCustomerData } from './OwnerCustomerData';

// Seite „Kundendaten“, Abschnitt „Löschfristen“ (Prototyp inhaber-kundendaten, ADR 0066 „Löschfrist im
// Inhaber-Bereich“): zwei Fristen, einstellbar sind nur die Monate (1 bis 24, vorläufige Angabe des Anwalts). Wird eine
// Frist kürzer, fragt das Blatt erst nach und nennt die Folge: Der nächste tägliche Lauf löscht, was dann älter ist,
// und das lässt sich nicht rückgängig machen. Länger oder gleich speichert ohne Rückfrage. API hereingereicht.

const TZ = 'Europe/Berlin';
const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';

const customerDataApi: OwnerCustomerDataApi = {
  search: () => Promise.resolve({ status: 'failed' }),
  erase: () => Promise.resolve({ status: 'unclear' }),
};

function fakeRetention(
  options: {
    readonly read?: () => ReadRetentionOutcome;
    readonly save?: (settings: RetentionSettings) => SaveRetentionOutcome;
  } = {},
) {
  let stored: RetentionSettings = { customer_entry_months: 24, order_customer_data_months: 18 };
  const saved: RetentionSettings[] = [];
  const api: OwnerRetentionApi = {
    read: () => Promise.resolve(options.read?.() ?? { status: 'ok', settings: stored }),
    save: (settings) => {
      saved.push(settings);
      const special = options.save?.(settings);
      if (special !== undefined) return Promise.resolve(special);
      stored = settings;
      return Promise.resolve({ status: 'ok', changed: true });
    },
  };
  return { api, saved };
}

function renderPage(retentionApi: OwnerRetentionApi, connection: ConnectionStatus = 'online') {
  const onSheetChange = vi.fn();
  render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerCustomerData
        api={customerDataApi}
        retentionApi={retentionApi}
        connection={connection}
        timezone={TZ}
        restaurantName="Pizzeria Beispiel (erfunden)"
        saveFile={vi.fn()}
        onSessionExpired={vi.fn()}
        onSheetChange={onSheetChange}
        onShowOverview={vi.fn()}
      />
    </WorkHoldsProvider>,
  );
  return { onSheetChange };
}

function panel() {
  return screen.getByRole('region', { name: 'Löschfristen' });
}

async function openSheet(row: 'Frist Kundeneintrag' | 'Frist Kundendaten in Bestellungen') {
  await within(panel()).findByText('24 Monate nach der letzten Bestellung');
  fireEvent.click(within(panel()).getByRole('button', { name: new RegExp(row) }));
  return screen.getByRole('dialog');
}

describe('OwnerCustomerData: Löschfristen', () => {
  it('shows both periods from the server, without a note about the lawyer', async () => {
    renderPage(fakeRetention().api);
    expect(await within(panel()).findByText('24 Monate nach der letzten Bestellung')).toBeDefined();
    expect(within(panel()).getByText('18 Monate nach der Bestellung')).toBeDefined();
    expect(within(panel()).getByText('Gelöscht wird einmal am Tag von selbst.')).toBeDefined();
    expect(panel().textContent).not.toMatch(/Anwalt|Vorläufig/);
    expect(
      within(panel()).getByText('Belege sind davon nicht betroffen, sie bleiben 10 Jahre.'),
    ).toBeDefined();
  });

  it('asks before a shorter period and names the consequence; only then it saves', async () => {
    const { api, saved } = fakeRetention();
    const { onSheetChange } = renderPage(api);
    const dialog = await openSheet('Frist Kundeneintrag');
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect(
      within(dialog).getByRole('heading', { name: 'Frist für den Kundeneintrag' }),
    ).toBeDefined();
    const months = within(dialog).getByLabelText<HTMLInputElement>('Monate');
    expect(months.value).toBe('24');
    expect(within(dialog).getByText('Gezählt ab der letzten Bestellung.')).toBeDefined();

    fireEvent.change(months, { target: { value: '12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    const confirm = await screen.findByRole('dialog', { name: 'Frist verkürzen?' });
    expect(confirm.textContent).toMatch(/24 auf 12 Monate/);
    expect(confirm.textContent).toMatch(/nächste tägliche Lauf/);
    expect(confirm.textContent).toMatch(/Lässt sich nicht rückgängig machen/);
    // Die Warnung gehört zur Beschreibung des Dialogs, damit sie beim Öffnen mit vorgelesen wird.
    const describedBy = confirm.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent).toMatch(/nicht rückgängig/);
    expect(saved).toEqual([]);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Frist verkürzen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(saved).toEqual([{ customer_entry_months: 12, order_customer_data_months: 18 }]);
    expect(await within(panel()).findByText('12 Monate nach der letzten Bestellung')).toBeDefined();
    expect(
      screen.getByText('Gespeichert: Kundeneintrag 12 Monate nach der letzten Bestellung.', {
        selector: '.toast',
      }),
    ).toBeDefined();
    expect(document.activeElement).toBe(
      within(panel()).getByRole('button', { name: /Frist Kundeneintrag/ }),
    );
  });

  it('says when shortening the order period that open orders stay until they are closed', async () => {
    renderPage(fakeRetention().api);
    const dialog = await openSheet('Frist Kundendaten in Bestellungen');
    expect(dialog.textContent).toMatch(/außer bei noch offenen Bestellungen/);
    expect(dialog.textContent).toContain('1 bis 24. Länger geht nicht.');
    expect(dialog.textContent).not.toMatch(/Anwalt|orläufig/);
    fireEvent.change(within(dialog).getByLabelText('Monate'), { target: { value: '6' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    const confirm = await screen.findByRole('dialog', { name: 'Frist verkürzen?' });
    expect(confirm.textContent).toMatch(/Offene Bestellungen behalten ihre Kundendaten/);
    expect(confirm.textContent).toMatch(/Die Belege bleiben/);
  });

  it('goes back from the question to the number without saving', async () => {
    const { api, saved } = fakeRetention();
    renderPage(api);
    const dialog = await openSheet('Frist Kundeneintrag');
    fireEvent.change(within(dialog).getByLabelText('Monate'), { target: { value: '6' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    const confirm = await screen.findByRole('dialog', { name: 'Frist verkürzen?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Zurück' }));
    const again = await screen.findByRole('dialog', { name: 'Frist für den Kundeneintrag' });
    expect(within(again).getByLabelText<HTMLInputElement>('Monate').value).toBe('6');
    expect(saved).toEqual([]);
  });

  it('does not carry an error of the question back to the number', async () => {
    const { api } = fakeRetention({ save: () => ({ status: 'invalid' }) });
    renderPage(api);
    const dialog = await openSheet('Frist Kundeneintrag');
    fireEvent.change(within(dialog).getByLabelText('Monate'), { target: { value: '6' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    const confirm = await screen.findByRole('dialog', { name: 'Frist verkürzen?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Frist verkürzen' }));
    expect((await within(confirm).findByRole('alert')).textContent).toMatch(/nicht speichern/);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Zurück' }));
    const again = await screen.findByRole('dialog', { name: 'Frist für den Kundeneintrag' });
    expect(within(again).queryByRole('alert')).toBeNull();
  });

  it('saves a longer or equal period without asking', async () => {
    const { api, saved } = fakeRetention();
    renderPage(api);
    const dialog = await openSheet('Frist Kundendaten in Bestellungen');
    expect(within(dialog).getByText('Gezählt ab dem Tag der Bestellung.')).toBeDefined();
    fireEvent.change(within(dialog).getByLabelText('Monate'), { target: { value: '20' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(saved).toEqual([{ customer_entry_months: 24, order_customer_data_months: 20 }]);
    expect(await within(panel()).findByText('20 Monate nach der Bestellung')).toBeDefined();
  });

  it('accepts only whole months from 1 to 24 and sends nothing otherwise', async () => {
    const { api, saved } = fakeRetention();
    renderPage(api);
    const dialog = await openSheet('Frist Kundeneintrag');
    const months = within(dialog).getByLabelText('Monate');
    for (const value of ['0', '25', 'zwölf', '1,5', '']) {
      fireEvent.change(months, { target: { value } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
      expect(within(dialog).getByText('Bitte eine Zahl von 1 bis 24 eingeben.')).toBeDefined();
      expect(months.getAttribute('aria-invalid')).toBe('true');
    }
    expect(saved).toEqual([]);
    expect(screen.queryByRole('dialog', { name: 'Frist verkürzen?' })).toBeNull();
  });

  it('says so when saving fails and keeps the sheet open', async () => {
    const { api } = fakeRetention({ save: () => ({ status: 'unclear' }) });
    renderPage(api);
    const dialog = await openSheet('Frist Kundendaten in Bestellungen');
    fireEvent.change(within(dialog).getByLabelText('Monate'), { target: { value: '24' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/Keine sichere Antwort/);
  });

  it('offers a retry when the periods do not load, announced in a region that was there from the start', async () => {
    let answer: ReadRetentionOutcome = { status: 'failed' };
    renderPage(fakeRetention({ read: () => answer }).api);
    const region = within(panel()).getByRole('status');
    expect(await within(panel()).findByText('Die Löschfristen laden gerade nicht.')).toBe(region);
    answer = {
      status: 'ok',
      settings: { customer_entry_months: 9, order_customer_data_months: 9 },
    };
    fireEvent.click(within(panel()).getByRole('button', { name: 'Erneut laden' }));
    expect(await within(panel()).findByText('9 Monate nach der letzten Bestellung')).toBeDefined();
  });

  it('blocks changing without a connection and says why', async () => {
    renderPage(fakeRetention().api, 'offline');
    await within(panel()).findByText('24 Monate nach der letzten Bestellung');
    const change = within(panel()).getByRole('button', { name: /Frist Kundeneintrag/ });
    expect(change.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(change);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);
  });
});
