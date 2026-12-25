import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALPHA, contractPath, effectivePath } from '../test/contract-app';
import {
  alertText,
  findSignInForm,
  recordLiveEntries,
  signInThroughForm,
} from '../test/operator-screens';
import {
  deferred,
  rawReply,
  SESSION_PATH,
  type Deferred,
  type OperatorServerDouble,
  type Reply,
} from '../test/operator-server-double';
import {
  answer as answerQuestion,
  CUSTOMER_PAGE,
  fieldOf,
  FORMS,
  openForm,
  press,
  question,
  serverForForms,
  shownPath,
  type,
  type FormCase,
} from '../test/unsaved-app';

// Läuft die Sitzung ab, während etwas eingetippt ist, sagt die Anmelde-Seite, was mit der Eingabe ist. Die Eingabe
// selbst überlebt die neue Anmeldung nicht und liegt nirgends im Browser (ADR 0071).

const EXPIRED = 'Deine Sitzung ist abgelaufen oder wurde beendet.';
const LOST = 'Deine Eingabe wurde nicht gespeichert.';
const SAVED = 'Deine Eingabe wurde noch gespeichert.';
const UNCLEAR =
  'Unklar, ob deine Eingabe noch gespeichert wurde. Sieh nach, bevor du sie noch einmal anlegst.';

const contract = FORMS[0] as FormCase; // Die Liste steht fest: zuerst der Vertrag, dann die Preisliste.
const SAVING = FORMS.flatMap((form) =>
  form.savesTo === null ? [] : [[form.name, form, form.savesTo] as const],
);

// Zurück zur Seite nach einer Pause: Dann fragt die App nach der Sitzung.
async function returnToExpired(server: OperatorServerDouble): Promise<void> {
  server.session = 401;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

describe.each(SAVING)('%s', (_name, form, postPath) => {
  it('sagt nach dem Ablauf, dass die Eingabe nicht gespeichert wurde, sichtbar und als Ansage', async () => {
    const server = serverForForms();
    await openForm(form);
    type(form, form.typed);
    const said = recordLiveEntries();
    await returnToExpired(server);

    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
    expect(said()).toEqual([{ text: `Bitte neu anmelden. ${EXPIRED} ${LOST}`, alert: false }]);
  });

  it('auch, wenn erst das Speichern die abgelaufene Sitzung bemerkt', async () => {
    const server = serverForForms();
    server.posts.set(postPath, 401);
    await openForm(form);
    type(form, form.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));

    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
  });

  it('behauptet nichts, solange das Speichern noch läuft, und weiß es danach genau', async () => {
    const server = serverForForms();
    const answer = deferred();
    server.posts.set(postPath, answer);
    await openForm(form);
    type(form, form.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    await returnToExpired(server);

    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${UNCLEAR}`)).toBeTruthy();
    await act(async () => answer.resolve(401));
    expect(await screen.findByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
    expect(screen.queryByText(`${EXPIRED} ${UNCLEAR}`)).toBeNull();
  });

  it('vergisst einen unklaren Versuch nicht, wenn der zweite abgewiesen wird', async () => {
    const server = serverForForms();
    server.posts.set(postPath, 500);
    await openForm(form);
    type(form, form.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    await screen.findByText('Unklar, ob die Fassung angelegt wurde.');

    server.posts.set(postPath, 401);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${UNCLEAR}`)).toBeTruthy();
  });

  it('auch nicht, wenn das Formular beim zweiten schon verlassen ist', async () => {
    const server = serverForForms();
    server.posts.set(postPath, 500);
    await openForm(form);
    type(form, form.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    await screen.findByText('Unklar, ob die Fassung angelegt wurde.');

    const second = deferred();
    server.posts.set(postPath, second);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    press(within(screen.getByRole('navigation', { name: 'Bereiche' })).getByText('Kunden'));
    await act(async () => second.resolve(401));
    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${UNCLEAR}`)).toBeTruthy();
  });

  it('sagt ohne Änderung nur, dass die Sitzung abgelaufen ist', async () => {
    const server = serverForForms();
    await openForm(form);
    await returnToExpired(server);
    await findSignInForm();
    expect(screen.getByText(EXPIRED)).toBeTruthy();
  });

  it('zeigt nach der neuen Anmeldung ein frisches Formular; Getipptes liegt weder in Speicher noch Adresse', async () => {
    const server = serverForForms();
    await openForm(form);
    const before = fieldOf(form).value;
    type(form, form.typed);
    await returnToExpired(server);
    await findSignInForm();
    server.session = 200;
    await signInThroughForm();

    await screen.findByLabelText(form.field);
    expect(fieldOf(form).value).toBe(before);
    expect(shownPath()).toBe(form.path);
    expect(JSON.stringify(window.history.state)).not.toContain(form.typed);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });
});

describe('Vertrag: andere Wege zum Ablauf', () => {
  it('während eine andere Anfrage des Formulars die Sitzung nicht mehr findet', async () => {
    const server = serverForForms({ [effectivePath('2027-03-01')]: 401 });
    await openForm(contract);
    type({ field: 'Gültig ab' }, '2027-03-01');
    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(0);
  });

  it('nachdem man das Formular während des Speicherns verlassen hat', async () => {
    const server = serverForForms();
    const answer = deferred();
    server.posts.set(contractPath(ALPHA), answer);
    await openForm(contract);
    type(contract, contract.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    await waitFor(() => expect(shownPath()).toBe(CUSTOMER_PAGE));
    await act(async () => answer.resolve(401));

    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
  });

  it('eine offene Rückfrage verschwindet mit der Seite', async () => {
    const server = serverForForms();
    await openForm(contract);
    type(contract, contract.typed);
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    expect(question()).not.toBeNull();
    await returnToExpired(server);
    await findSignInForm();
    expect(question()).toBeNull();
    expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
    expect(server.to('GET', SESSION_PATH).length).toBeGreaterThan(1);
  });

  it('das eigene Abmelden sagt nichts über eine Eingabe', async () => {
    serverForForms();
    await openForm(contract);
    press(screen.getByRole('button', { name: 'Abmelden' }));
    await findSignInForm();
    expect(screen.queryByText(new RegExp(LOST))).toBeNull();
  });
});

describe('ein Speichern läuft noch oder ist gescheitert, wenn die Sitzung endet', () => {
  const REFUSED = rawReply(400, JSON.stringify({ error: 'bad_request' }));
  const CREATED = rawReply(201, JSON.stringify({ tenant_id: ALPHA, version_no: 1 }));
  const day = FORMS[2] as FormCase; // Der Stichtag steht an dritter Stelle.
  const menu = (name: string) =>
    within(screen.getByRole('navigation', { name: 'Bereiche' })).getByRole('link', { name });
  const signOutButton = () => screen.getByRole('button', { name: 'Abmelden' });
  const settled = (answer: Deferred, reply: Exclude<Reply, Deferred>) =>
    act(async () => answer.resolve(reply));

  async function sendSlowly() {
    const server = serverForForms();
    const answer = deferred();
    server.posts.set(contractPath(ALPHA), answer);
    await openForm(contract);
    type(contract, contract.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    return { server, answer };
  }

  it.each([
    ['abgelehnt', REFUSED, LOST],
    ['unklar', 500, UNCLEAR],
  ] as const)(
    'im offenen Formular %s: Die Anmelde-Seite sagt dasselbe',
    async (_name, reply, text) => {
      const { server, answer } = await sendSlowly();
      await settled(answer, reply);
      await returnToExpired(server);
      await findSignInForm();
      expect(screen.getByText(`${EXPIRED} ${text}`)).toBeTruthy();
    },
  );

  it.each([
    ['abgelehnt', REFUSED, LOST],
    ['unklar', 500, UNCLEAR],
  ] as const)(
    'nach dem Verlassen %s und noch nicht geschlossen: Die Meldung geht nicht mit der Hülle verloren',
    async (_name, reply, text) => {
      const { server, answer } = await sendSlowly();
      press(menu('Kunden'));
      await settled(answer, reply);
      await returnToExpired(server);
      await findSignInForm();
      expect(screen.getByText(`${EXPIRED} ${text}`)).toBeTruthy();
    },
  );

  it('zusammen mit Getipptem auf einer anderen Seite bleibt es beim Nachsehen, auch wenn es noch ankommt', async () => {
    const { server, answer } = await sendSlowly();
    press(menu('Preisliste'));
    await screen.findByLabelText(day.field);
    type(day, day.typed);
    const said = recordLiveEntries();
    await returnToExpired(server);
    await findSignInForm();
    expect(screen.getByText(`${EXPIRED} ${UNCLEAR}`)).toBeTruthy();

    await settled(answer, CREATED);
    expect(screen.getByText(`${EXPIRED} ${UNCLEAR}`)).toBeTruthy();
    expect(said().map(({ text }) => text)).toEqual([`Bitte neu anmelden. ${EXPIRED} ${UNCLEAR}`]);
  });

  it('kommt das Speichern noch an, steht es da und wird einmal angesagt', async () => {
    const { server, answer } = await sendSlowly();
    await returnToExpired(server);
    await findSignInForm();
    const said = recordLiveEntries();
    await settled(answer, CREATED);
    expect(screen.getByText(`${EXPIRED} ${SAVED}`)).toBeTruthy();
    // Nur was neu ist: Der ganze Satz klänge, als wäre noch eine Sitzung zu Ende.
    expect(said()).toEqual([{ text: SAVED, alert: false }]);
  });

  it('der Hinweis bleibt, bis die neue Anmeldung gelungen ist, auch nach einem Fehlversuch', async () => {
    const { server, answer } = await sendSlowly();
    await returnToExpired(server);
    const form = await findSignInForm();
    server.signIn = 401;
    await signInThroughForm();
    await within(form).findByText('Anmeldung nicht möglich.');
    expect(screen.getByText(`${EXPIRED} ${UNCLEAR}`)).toBeTruthy();

    // Was die Anmelde-Seite selbst gesagt hat, bleibt dabei stehen.
    expect(alertText()).toContain('Anmeldung nicht möglich.');
    await settled(answer, 401);
    expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
    expect(alertText()).toContain('Anmeldung nicht möglich.');
  });

  it('eine dringende Ansage aus der alten Sitzung bleibt nicht stehen', async () => {
    const { server, answer } = await sendSlowly();
    await settled(answer, 500);
    expect(alertText()).not.toBe('');
    await returnToExpired(server);
    await findSignInForm();
    expect(alertText()).toBe('');
  });

  it('eine späte Ablehnung aus der alten Sitzung beendet die neue nicht', async () => {
    const { server, answer } = await sendSlowly();
    await returnToExpired(server);
    await findSignInForm();
    server.session = 200;
    await signInThroughForm();
    await screen.findByLabelText(contract.field);

    await settled(answer, 401);
    expect(screen.queryByRole('form', { name: 'Anmelden' })).toBeNull();
    expect(screen.getByLabelText(contract.field)).toBeTruthy();
  });

  it('auch nicht, wenn sie im selben Moment kommt wie die neue Anmeldung', async () => {
    const { server, answer } = await sendSlowly();
    await returnToExpired(server);
    await findSignInForm();
    const signIn = deferred();
    server.signIn = signIn;
    server.session = 200;
    await signInThroughForm();
    await act(async () => {
      signIn.resolve(204);
      answer.resolve(401);
    });
    expect(await screen.findByLabelText(contract.field)).toBeTruthy();
  });

  it('die späte Antwort auf ein altes Abmelden beendet die neue Sitzung nicht', async () => {
    const server = serverForForms();
    const signOut = deferred();
    server.signOut = signOut;
    await openForm(contract);
    press(signOutButton());
    await returnToExpired(server);
    await findSignInForm();
    server.session = 200;
    await signInThroughForm();
    await screen.findByLabelText(contract.field);
    type(contract, contract.typed);

    await settled(signOut, 204);
    expect(fieldOf(contract).value).toBe(contract.typed);
  });

  describe('beim eigenen Abmelden', () => {
    it('steht da, dass der Ausgang offen ist, und danach, was wahr ist', async () => {
      const { answer } = await sendSlowly();
      const said = recordLiveEntries();
      press(signOutButton());
      await findSignInForm();
      expect(screen.getByText(UNCLEAR)).toBeTruthy();
      expect(screen.queryByText(new RegExp(EXPIRED))).toBeNull();

      await settled(answer, 401);
      expect(within(screen.getByRole('main')).getByText(LOST)).toBeTruthy();
      expect(screen.queryByText(UNCLEAR)).toBeNull();
      expect(said()).toEqual([
        { text: `Abgemeldet. ${UNCLEAR}`, alert: false },
        { text: LOST, alert: false },
      ]);
    });

    it('auch wenn das Speichern erst nach dem Klick auf „Abmelden“ begann', async () => {
      const server = serverForForms();
      const signOut = deferred();
      const answer = deferred();
      server.signOut = signOut;
      server.posts.set(contractPath(ALPHA), answer);
      await openForm(contract);
      press(signOutButton());
      type(contract, contract.typed);
      fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
      await settled(signOut, 204);
      await findSignInForm();
      expect(within(screen.getByRole('main')).getByText(UNCLEAR)).toBeTruthy();
      await settled(answer, 401);
      expect(within(screen.getByRole('main')).getByText(LOST)).toBeTruthy();
    });

    it('ändert eine Störung danach nichts und meldet sich nicht über der Anmeldung', async () => {
      const { answer } = await sendSlowly();
      press(signOutButton());
      await findSignInForm();
      await settled(answer, 500);
      expect(screen.getByText(UNCLEAR)).toBeTruthy();
      expect(alertText()).toBe('');
    });

    it('auch wenn dabei Getipptes auf einer anderen Seite verworfen wird', async () => {
      const { answer } = await sendSlowly();
      press(menu('Preisliste'));
      await screen.findByLabelText(day.field);
      type(day, day.typed);
      press(signOutButton());
      answerQuestion('Verwerfen');
      await findSignInForm();
      expect(screen.getByText(UNCLEAR)).toBeTruthy();
      await settled(answer, CREATED);
      expect(within(screen.getByRole('main')).getByText(SAVED)).toBeTruthy();
    });

    // Das Speichern antwortet, während das Abmelden noch läuft.
    it.each([
      ['abgelehnt, Formular offen', REFUSED, LOST, false],
      ['unklar, Formular offen', 500, UNCLEAR, false],
      ['abgelehnt, Formular verlassen', REFUSED, LOST, true],
      ['unklar, Formular verlassen', 500, UNCLEAR, true],
    ] as const)('%s: Der Ausgang bleibt stehen', async (_name, reply, text, left) => {
      const { server, answer } = await sendSlowly();
      const signOut = deferred();
      server.signOut = signOut;
      if (left) press(screen.getByRole('link', { name: 'Zum Kunden' }));
      press(signOutButton());
      await settled(answer, reply);
      await settled(signOut, 204);
      await findSignInForm();
      expect(screen.getByText(text)).toBeTruthy();
    });

    it('überschreibt die Antwort darauf nicht, was die abgelaufene Sitzung schon gesagt hat', async () => {
      const { server, answer } = await sendSlowly();
      const signOut = deferred();
      server.signOut = signOut;
      press(signOutButton());
      await settled(answer, 401);
      await findSignInForm();
      await settled(signOut, 204);
      expect(screen.getByText(`${EXPIRED} ${LOST}`)).toBeTruthy();
    });
  });
});
