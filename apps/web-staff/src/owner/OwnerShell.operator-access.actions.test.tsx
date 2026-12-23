import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OperatorPermission } from '@fluvo/schemas';
import { expectNoAccessLock } from './operator-access.test-support';
import {
  ACTIONS,
  FORBIDDEN,
  announcedText,
  openArchiveAsk,
  openCategories,
  openItem,
  openLegalAsk,
  openNewItem,
  openPriceSheet,
  openSizes,
  pageReady,
  renderMenuPage,
  settle,
  sheet,
  visibleText,
  type Mode,
} from './owner-menu-access.test-support';
import { FUNGHI_NAME, SPINACI_NAME, WATER_NAME } from './owner-menu-data.test-support';
import { ALL_WRITES, menuServer } from './owner-menu-server.test-support';

// Speisekarte im Betreiber-Zugriff mit der Befugnis `menu` (ADR 0075): Der Betreiber pflegt die Karte wie der Inhaber.
// Nichts ist gesperrt, nirgends steht der Grund einer Sperre. Jede Handlung ist ein Tipp, genau eine Anfrage und danach
// genau ein neuer Stand — derselbe wie beim Inhaber. Weist der Server sie doch ab (403), steht es sichtbar da und wird
// angesagt, das Blatt bleibt mit der Eingabe offen; ist der Zugriff vorbei (401), erfährt es die App. API
// hereingereicht, ein Server im Speicher, erfundene Testdaten.

const MENU: readonly OperatorPermission[] = ['menu'];

describe('Tabelle der Handlungen', () => {
  it('deckt jede ändernde Anfrage der Seite ab', () => {
    const covered = new Set(ACTIONS.flatMap((action) => action.sends));
    expect(ALL_WRITES.filter((name) => !covered.has(name))).toEqual([]);
  });
});

describe.each<[string, Mode]>([
  ['im Betreiber-Zugriff mit der Befugnis „menu“', MENU],
  ['als Inhaber ohne Zugriff', 'owner'],
])('Speisekarte %s', (_, mode) => {
  it.each(ACTIONS)('$name: ein Tipp, eine Anfrage, ein neuer Stand', async (action) => {
    const server = menuServer();
    renderMenuPage(server, mode);
    await pageReady(server);
    const before = { ...server.reads };

    await action.run();

    await waitFor(() => expect(server.sent).toEqual(action.sends));
    await waitFor(() =>
      expect(server.reads).toEqual({
        menu: before.menu + action.refresh.menu,
        maintenance: before.maintenance + action.refresh.maintenance,
      }),
    );
    await settle();
    expect(server.sent).toEqual(action.sends);
    expect(server.reads).toEqual({
      menu: before.menu + action.refresh.menu,
      maintenance: before.maintenance + action.refresh.maintenance,
    });
  });
});

describe('Speisekarte im Betreiber-Zugriff mit der Befugnis „menu“: Antworten des Servers', () => {
  it.each(ACTIONS)('$name: eine Ablehnung steht sichtbar da und wird angesagt', async (action) => {
    const server = menuServer({ answer: 'forbidden' });
    renderMenuPage(server, MENU);
    await pageReady(server);

    await action.run();

    await waitFor(() => expect(server.sent).toHaveLength(1));
    await settle();
    expect(server.sent).toEqual(action.sends.slice(0, 1));
    if (action.kept !== undefined) {
      expect(within(sheet()).getByLabelText(action.kept.label)).toHaveProperty(
        'value',
        action.kept.value,
      );
    }
    await waitFor(() => expect(visibleText()).toContain(FORBIDDEN));
    expect(announcedText()).toContain(FORBIDDEN);
    expect(document.body.textContent).not.toContain('Das darf nur der Inhaber.');
  });

  it.each(ACTIONS)('$name: ist der Zugriff vorbei, erfährt es die App', async (action) => {
    const server = menuServer({ answer: 'session_expired' });
    const page = renderMenuPage(server, MENU);
    await pageReady(server);

    await action.run();

    // Mindestens einmal: Auch die Lesungen danach melden den beendeten Zugriff; die App beendet ihn beim ersten Mal.
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalled());
    await settle();
    expect(server.sent).toEqual(action.sends.slice(0, 1));
  });
});

describe('Speisekarte im Betreiber-Zugriff mit der Befugnis „menu“: nichts gesperrt', () => {
  it('nennt auf der Seite keinen Grund; „Momentan aus“, „Neuer Artikel“ und „Kategorien“ sind offen', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);

    expectNoAccessLock();
    for (const name of [`Momentan aus: ${FUNGHI_NAME}`, 'Neuer Artikel', 'Kategorien']) {
      const button = screen.getByRole('button', { name });
      expect(button.hasAttribute('aria-disabled')).toBe(false);
      expect(button.hasAttribute('aria-describedby')).toBe(false);
    }
  });

  it('öffnet das Blatt eines Gerichts zum Ändern: Felder nehmen an, Knöpfe und Chips sind offen', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);
    const dialog = await openItem(FUNGHI_NAME);

    expectNoAccessLock();
    for (const field of within(dialog).getAllByRole('textbox')) {
      expect(field.hasAttribute('readonly')).toBe(false);
    }
    for (const name of [
      'Speichern',
      'Von der Karte nehmen',
      'Zutat anlegen',
      'Extra anlegen',
      'Wahlgruppe anlegen',
    ]) {
      expect(within(dialog).getByRole('button', { name }).hasAttribute('aria-disabled')).toBe(
        false,
      );
    }
    for (const group of ['Allergene', 'Steuersatz', 'Kategorie']) {
      for (const chip of within(within(dialog).getByRole('group', { name: group })).getAllByRole(
        'button',
      )) {
        expect(chip.hasAttribute('aria-disabled')).toBe(false);
      }
    }
  });

  it('öffnet das Formular einer Zutat zum Ändern, ohne Grund', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);
    const dialog = await openItem(FUNGHI_NAME);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zutat anlegen' }));

    const name = within(dialog).getByLabelText('Name');
    expect(name.hasAttribute('readonly')).toBe(false);
    expect(
      within(dialog).getByRole('button', { name: 'Zutat speichern' }).hasAttribute('aria-disabled'),
    ).toBe(false);
    expectNoAccessLock();
  });

  it('öffnet Kategorien und Größen zum Ändern, ohne Grund', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);

    const categories = await openCategories();
    expectNoAccessLock();
    expect(within(categories).getByLabelText('Neue Kategorie').hasAttribute('readonly')).toBe(
      false,
    );
    expect(
      within(categories).getByRole('button', { name: 'Anlegen' }).hasAttribute('aria-disabled'),
    ).toBe(false);

    const sizes = await openSizes();
    expectNoAccessLock();
    expect(within(sizes).getByLabelText('Neue Größe').hasAttribute('readonly')).toBe(false);
    expect(
      within(sizes).getByRole('button', { name: 'Anlegen' }).hasAttribute('aria-disabled'),
    ).toBe(false);
  });

  it('öffnet „Neuer Artikel“ zum Anlegen, ohne Grund', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);

    const dialog = await openNewItem();

    expectNoAccessLock();
    expect(within(dialog).getByLabelText('Name').hasAttribute('readonly')).toBe(false);
    expect(
      within(dialog).getByRole('button', { name: 'Anlegen' }).hasAttribute('aria-disabled'),
    ).toBe(false);
  });

  it('zeigt die Warnung zu rechtlichen Angaben bestätigbar, ohne Grund', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);

    const ask = await openLegalAsk();

    expectNoAccessLock();
    expect(
      within(ask)
        .getByRole('button', { name: 'Änderung bestätigen' })
        .hasAttribute('aria-disabled'),
    ).toBe(false);
  });

  it('zeigt die Rückfrage „von der Karte nehmen?“ bestätigbar, ohne Grund', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);

    const ask = await openArchiveAsk();

    expectNoAccessLock();
    expect(
      within(ask)
        .getByRole('button', { name: 'Von der Karte nehmen' })
        .hasAttribute('aria-disabled'),
    ).toBe(false);
  });

  it.each([SPINACI_NAME, WATER_NAME])(
    'öffnet „Preis eintragen“ für %s zum Speichern, ohne Grund',
    async (name) => {
      const server = menuServer();
      renderMenuPage(server, MENU);
      await pageReady(server);

      const dialog = await openPriceSheet(name);

      expectNoAccessLock();
      for (const field of within(dialog).getAllByRole('textbox')) {
        expect(field.hasAttribute('readonly')).toBe(false);
      }
      expect(
        within(dialog)
          .getByRole('button', { name: 'Speichern und zurückholen' })
          .hasAttribute('aria-disabled'),
      ).toBe(false);
    },
  );
});

describe('Speisekarte im Betreiber-Zugriff mit der Befugnis „menu“: doppelt und unklar', () => {
  it('schickt bei doppeltem Tipp auf „Speichern“ eine Anfrage', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);
    const dialog = await openItem(FUNGHI_NAME);
    fireEvent.change(within(dialog).getByLabelText('Groß in €'), { target: { value: '12,90' } });

    const save = within(dialog).getByRole('button', { name: 'Speichern' });
    fireEvent.click(save);
    fireEvent.click(save);

    await waitFor(() => expect(server.sent).toEqual(['changePrices']));
    await settle();
    expect(server.sent).toEqual(['changePrices']);
  });

  it('schickt bei doppeltem Tipp auf „Anlegen“ eine Anfrage', async () => {
    const server = menuServer();
    renderMenuPage(server, MENU);
    await pageReady(server);
    const dialog = await openCategories();
    fireEvent.change(within(dialog).getByLabelText('Neue Kategorie'), {
      target: { value: 'Salate (erfunden)' },
    });

    const create = within(dialog).getByRole('button', { name: 'Anlegen' });
    fireEvent.click(create);
    fireEvent.click(create);

    await waitFor(() => expect(server.sent).toEqual(['createCategory']));
    await settle();
    expect(server.sent).toEqual(['createCategory']);
  });

  it('legt nach unklarer Antwort mit demselben Schlüssel noch einmal an', async () => {
    const server = menuServer({ answers: ['unclear'] });
    renderMenuPage(server, MENU);
    await pageReady(server);
    const dialog = await openCategories();
    fireEvent.change(within(dialog).getByLabelText('Neue Kategorie'), {
      target: { value: 'Salate (erfunden)' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(server.sent).toEqual(['createCategory']));
    await settle();

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));

    await waitFor(() => expect(server.sent).toEqual(['createCategory', 'createCategory']));
    const keys = server.bodies.map(({ body }) =>
      typeof body === 'object' && body !== null && 'idempotency_key' in body
        ? body.idempotency_key
        : undefined,
    );
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
  });
});
