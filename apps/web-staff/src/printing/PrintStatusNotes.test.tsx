import { act, render, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PrintingStatusResponse, WaitingPrintJob } from '@fluvo/schemas';
import { recordLiveEntries } from '../../test/live-regions';
import { WriteLockProvider } from '../operator/write-lock';
import { CopyStateNote } from '../today/CopyStateNote';
import { PrintStatusAlert, PrintStatusNotes } from './PrintStatusNotes';

// Hinweis oben auf Übersicht und „Heute“ (Prototyp annahme-heute `printAlertsHtml`, `note note--error` mit
// „Ansehen“): Ist der Drucker gestört, steht das mit dem Handgriff da; warten Bons zu lange, steht je Exemplar eine
// Zeile mit Ursache, Handgriff und „Ansehen“; der Drucker steht nur dabei, wenn keine Zeile seine Ursache nennt. Höchstens drei Zeilen, der
// Rest als „und N weitere“. Ist der Stand zu lange nicht abrufbar, steht statt allem „Druckzustand unbekannt seit …“.
// Angesagt wird über eine eigene Region (`PrintStatusAlert`) beim Erscheinen und bei einem Wechsel, nicht bei jeder
// Abfrage. Zeiten in der Zeitzone des Restaurants. Erfundene Testdaten.

const TIMEZONE = 'Europe/Berlin';
const CHECKED = '2026-10-06T16:10:00.000Z';

function status(
  printer: PrintingStatusResponse['printer'],
  waiting: WaitingPrintJob[] = [],
  waitingMore = 0,
  checkedAt = CHECKED,
): PrintingStatusResponse {
  return { printer, waiting, waiting_more: waitingMore, checked_at: checkedAt };
}

function job(
  n: number,
  copy: WaitingPrintJob['copy_label'] = 'station',
  cause: WaitingPrintJob['cause'] = 'still_waiting',
): WaitingPrintJob {
  return {
    order_id: `0e0e0e0e-0e0e-4e0e-8e0e-00000000087${n}`,
    order_number: `087${n}`,
    copy_label: copy,
    cause,
    waiting_since: '2026-10-06T16:03:00.000Z',
  };
}

const SILENT_SINCE_1805 = { state: 'silent', last_seen_at: '2026-10-06T16:05:00.000Z' } as const;
const PAPER_OUT = { state: 'fault', cause: 'paper_out', since: CHECKED } as const;
const COVER_OPEN = { state: 'fault', cause: 'cover_open', since: CHECKED } as const;
const OTHER_FAULT = { state: 'fault', cause: 'other', since: CHECKED } as const;

const OPEN_NAME = /^Ansehen/;

function renderNotes(value: PrintingStatusResponse | null, unknownSince: string | null = null) {
  const onOpen = vi.fn<(orderId: string, orderNumber: string, trigger: HTMLElement) => void>();
  const view = render(
    <PrintStatusNotes
      status={value}
      unknownSince={unknownSince}
      timezone={TIMEZONE}
      onOpen={onOpen}
    />,
  );
  return {
    onOpen,
    container: view.container,
    rerender: (next: PrintingStatusResponse | null) =>
      view.rerender(<PrintStatusNotes status={next} timezone={TIMEZONE} onOpen={onOpen} />),
  };
}

function renderAlert(value: PrintingStatusResponse | null, unknownSince: string | null = null) {
  const view = render(
    <PrintStatusAlert status={value} unknownSince={unknownSince} timezone={TIMEZONE} />,
  );
  return {
    rerender: (next: PrintingStatusResponse | null, nextUnknown: string | null = null) =>
      view.rerender(
        <PrintStatusAlert status={next} unknownSince={nextUnknown} timezone={TIMEZONE} />,
      ),
  };
}

// Der Hinweis zu einem Titel: der Kasten, in dem er fett steht.
function noteOf(title: string): HTMLElement {
  const note = screen.getByText(title, { selector: 'b' }).closest<HTMLElement>('.note');
  if (note === null) throw new Error(`kein Hinweis zu ${title}`);
  return note;
}

function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('PrintStatusNotes: ohne Störung', () => {
  it.each([
    ['ohne Drucker', status({ state: 'none' })],
    ['mit laufendem Drucker', status({ state: 'ok' })],
  ])('zeigt %s und ohne wartende Bons nichts mehr', (_name, value) => {
    const { container, rerender } = renderNotes(status(PAPER_OUT));
    expect(noteOf('Drucker: Papier leer.')).toBeDefined();

    rerender(value);

    expect(textOf(container)).toBe('');
  });
});

describe('PrintStatusNotes: Drucker gestört, kein Bon wartet', () => {
  it('nennt einen schweigenden Drucker mit der Uhrzeit der letzten Verbindung', () => {
    renderNotes(status(SILENT_SINCE_1805));

    const note = noteOf('Drucker antwortet nicht.');
    expect(note.classList.contains('note--error')).toBe(true);
    expect(textOf(note)).toContain(
      'Seit 18:05 keine Verbindung. Strom und Netzkabel prüfen. Wartende Bons drucken von selbst, sobald er wieder läuft.',
    );
  });

  it('sagt bei einem nie verbundenen Drucker „Noch nie verbunden.“', () => {
    renderNotes(status({ state: 'silent', last_seen_at: null }));

    const text = textOf(noteOf('Drucker antwortet nicht.'));
    expect(text).toContain('Noch nie verbunden.');
    expect(text).toContain('Strom und Netzkabel prüfen.');
    expect(text).not.toContain('Seit');
  });

  it.each([
    [
      PAPER_OUT,
      'Drucker: Papier leer.',
      'Papier einlegen. Wartende Bons drucken danach von selbst.',
    ],
    [
      COVER_OPEN,
      'Drucker: Deckel offen.',
      'Deckel schließen. Wartende Bons drucken danach von selbst.',
    ],
    [
      OTHER_FAULT,
      'Drucker meldet eine Störung.',
      'Aus- und wieder einschalten. Wartende Bons drucken danach von selbst.',
    ],
  ] as const)('nennt die Störung %#: „%s“', (printer, title, text) => {
    renderNotes(status(printer));

    const note = noteOf(title);
    expect(note.classList.contains('note--error')).toBe(true);
    expect(textOf(note)).toContain(text);
  });

  it('bietet ohne wartenden Bon kein „Ansehen“ an', () => {
    renderNotes(status(PAPER_OUT));

    expect(within(noteOf('Drucker: Papier leer.')).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: OPEN_NAME })).toBeNull();
  });
});

describe('PrintStatusNotes: wartende Bons', () => {
  it('nennt je Exemplar Nummer, Exemplar und Ursache und ersetzt den Hinweis zum Drucker', () => {
    renderNotes(status(SILENT_SINCE_1805, [job(1, 'station', 'printer_silent')]));

    const note = noteOf('Bestellung 0871: Station nicht gedruckt');
    expect(note.classList.contains('note--error')).toBe(true);
    expect(textOf(note)).toContain(
      'Drucker antwortet nicht. Strom und Netzkabel prüfen, der Bon druckt dann von selbst.',
    );
    expect(screen.queryByText('Drucker antwortet nicht.', { selector: 'b' })).toBeNull();
  });

  it.each([
    ['Papier leer', PAPER_OUT, 'still_waiting', 'Drucker: Papier leer.'],
    ['Deckel offen', COVER_OPEN, 'paper_out', 'Drucker: Deckel offen.'],
    ['eine andere Störung', OTHER_FAULT, 'failed', 'Drucker meldet eine Störung.'],
    ['Schweigen', SILENT_SINCE_1805, 'fetched_unconfirmed', 'Drucker antwortet nicht.'],
  ] as const)(
    'nennt den Drucker (%s) zusätzlich, wenn keine Zeile dieselbe Ursache nennt',
    (_name, printer, cause, title) => {
      renderNotes(status(printer, [job(1, 'station', cause)]));

      expect(noteOf(title)).toBeDefined();
      expect(noteOf('Bestellung 0871: Station nicht gedruckt')).toBeDefined();
    },
  );

  it.each([
    ['Papier leer', PAPER_OUT, 'paper_out', 'Drucker: Papier leer.'],
    ['Deckel offen', COVER_OPEN, 'cover_open', 'Drucker: Deckel offen.'],
    ['eine andere Störung', OTHER_FAULT, 'printer_fault', 'Drucker meldet eine Störung.'],
  ] as const)(
    'nennt den Drucker (%s) nicht noch einmal, wenn eine Zeile dieselbe Ursache nennt',
    (_name, printer, cause, title) => {
      renderNotes(status(printer, [job(2, 'station', 'still_waiting'), job(1, 'station', cause)]));

      expect(screen.queryByText(title, { selector: 'b' })).toBeNull();
    },
  );

  // Was nach dem Handgriff von selbst druckt, hängt an der Ursache je Bon: ein abgelehnter oder unbestätigt geholter
  // Bon druckt auch danach nicht von selbst.
  it.each([
    [PAPER_OUT, 'Drucker: Papier leer.', 'Papier einlegen.'],
    [COVER_OPEN, 'Drucker: Deckel offen.', 'Deckel schließen.'],
    [OTHER_FAULT, 'Drucker meldet eine Störung.', 'Aus- und wieder einschalten.'],
  ] as const)(
    'verspricht bei gemischten Ursachen nicht, dass alle wartenden Bons von selbst drucken (%#)',
    (printer, title, action) => {
      renderNotes(
        status(printer, [job(1, 'station', 'still_waiting'), job(2, 'station', 'failed')]),
      );

      const text = textOf(noteOf(title));
      expect(text).not.toContain('Wartende Bons drucken danach von selbst.');
      expect(text).toContain(`${action} Bons mit derselben Ursache drucken danach von selbst.`);
    },
  );

  it('verspricht bei einem schweigenden Drucker und gemischten Ursachen nicht, dass alle wartenden Bons drucken', () => {
    renderNotes(status(SILENT_SINCE_1805, [job(1, 'station', 'fetched_unconfirmed')]));

    const text = textOf(noteOf('Drucker antwortet nicht.'));
    expect(text).not.toContain('Wartende Bons drucken');
    expect(text).toContain(
      'Bons mit derselben Ursache drucken von selbst, sobald er wieder läuft.',
    );
  });

  it('bleibt bei „Wartende Bons drucken danach von selbst“, wenn jede gezeigte Ursache sich von selbst löst', () => {
    renderNotes(
      status(PAPER_OUT, [job(1, 'station', 'still_waiting'), job(2, 'station', 'cover_open')]),
    );

    expect(textOf(noteOf('Drucker: Papier leer.'))).toContain(
      'Papier einlegen. Wartende Bons drucken danach von selbst.',
    );
  });

  it.each([
    ['station', 'Station'],
    ['fahrer_kunde', 'Fahrer/Kunde'],
    ['single', 'Bon'],
  ] as const)('benennt das Exemplar %s als „%s“', (copy, label) => {
    renderNotes(status(PAPER_OUT, [job(2, copy)]));

    expect(noteOf(`Bestellung 0872: ${label} nicht gedruckt`)).toBeDefined();
  });

  // Die Ursache kommt je Bon vom Server, nicht aus dem Zustand des Druckers der Seite. „Druckt dann von selbst“ nur bei
  // Ursachen, die sich mit dem Handgriff lösen; ein abgemeldeter Drucker, ein unbestätigt geholter oder ein
  // abgelehnter Bon druckt nie von selbst.
  it.each([
    ['paper_out', 'Papier leer. Papier einlegen, der Bon druckt dann von selbst.'],
    ['cover_open', 'Deckel offen. Deckel schließen, der Bon druckt dann von selbst.'],
    [
      'printer_silent',
      'Drucker antwortet nicht. Strom und Netzkabel prüfen, der Bon druckt dann von selbst.',
    ],
    [
      'printer_fault',
      'Drucker meldet eine Störung. Aus- und wieder einschalten, der Bon druckt dann von selbst.',
    ],
    [
      'still_waiting',
      'Drucker holt den Bon nicht ab. Drucker prüfen, der Bon druckt dann von selbst.',
    ],
    [
      'printer_revoked',
      'Drucker ist abgemeldet und druckt nicht mehr. Bon von Hand schreiben und den Inhaber ansprechen.',
    ],
    [
      'fetched_unconfirmed',
      'Drucker hat den Bon geholt, aber nicht bestätigt. Am Drucker nachsehen; fehlt der Bon, noch einmal drucken.',
    ],
    ['failed', 'Drucken hat nicht geklappt. Bitte noch einmal drucken.'],
  ] satisfies [WaitingPrintJob['cause'], string][])(
    'nennt zur Ursache %s den Handgriff',
    (cause, text) => {
      renderNotes(status({ state: 'ok' }, [job(3, 'station', cause)]));

      expect(textOf(noteOf('Bestellung 0873: Station nicht gedruckt'))).toContain(text);
    },
  );

  it.each(['printer_revoked', 'fetched_unconfirmed', 'failed'] as const)(
    'verspricht bei %s nicht, dass der Bon von selbst druckt',
    (cause) => {
      renderNotes(status(PAPER_OUT, [job(3, 'station', cause)]));

      expect(textOf(noteOf('Bestellung 0873: Station nicht gedruckt'))).not.toMatch(/von selbst/);
    },
  );

  it('öffnet mit „Ansehen“ das Blatt genau dieser Bestellung', () => {
    const second = job(5, 'fahrer_kunde');
    const { onOpen } = renderNotes(status(PAPER_OUT, [job(4), second]));

    const button = within(noteOf('Bestellung 0875: Fahrer/Kunde nicht gedruckt')).getByRole(
      'button',
      { name: 'Ansehen: Bestellung 0875, Fahrer/Kunde' },
    );
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(textOf(button)).toBe('Ansehen');
    fireEvent.click(button);

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]).toBe(second.order_id);
    expect(onOpen.mock.calls[0]?.[1]).toBe('0875');
  });

  it('gibt jedem „Ansehen“ einen eigenen Namen, auch bei zwei Exemplaren derselben Bestellung', () => {
    renderNotes(status(PAPER_OUT, [job(2, 'station'), job(2, 'fahrer_kunde')]));

    const names = screen
      .getAllByRole('button', { name: OPEN_NAME })
      .map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual([
      'Ansehen: Bestellung 0872, Station',
      'Ansehen: Bestellung 0872, Fahrer/Kunde',
    ]);
  });

  it('zeigt höchstens drei Zeilen und nennt den Rest samt der nicht gelieferten als „und N weitere“', () => {
    const { container } = renderNotes(
      status(
        COVER_OPEN,
        [1, 2, 3, 4, 5].map((n) => job(n, 'station', 'cover_open')),
        2,
      ),
    );

    expect(within(container).getAllByRole('button', { name: OPEN_NAME })).toHaveLength(3);
    for (const n of [1, 2, 3]) {
      expect(textOf(noteOf(`Bestellung 087${n}: Station nicht gedruckt`))).toContain(
        'Deckel offen. Deckel schließen, der Bon druckt dann von selbst.',
      );
    }
    expect(screen.queryByText('Bestellung 0874: Station nicht gedruckt')).toBeNull();
    expect(textOf(container)).toContain('und 4 weitere');
  });

  it('nennt „und N weitere“ auch, wenn nur der Server mehr kennt', () => {
    const { container } = renderNotes(status(COVER_OPEN, [job(1)], 3));

    expect(textOf(container)).toContain('und 3 weitere');
  });

  it('nennt bei höchstens drei Zeilen keine weiteren', () => {
    const { container } = renderNotes(status(COVER_OPEN, [job(1), job(2), job(3)]));

    expect(within(container).getAllByRole('button', { name: OPEN_NAME })).toHaveLength(3);
    expect(textOf(container)).not.toMatch(/weitere/);
  });
});

describe('PrintStatusNotes: Fokus', () => {
  it('holt den Fokus nicht zurück, wenn er „Ansehen“ ohne neues Ziel verlassen hat', async () => {
    const second = job(2, 'station', 'paper_out');
    const { rerender } = renderNotes(status(PAPER_OUT, [job(1, 'station', 'paper_out'), second]));
    const first = screen.getByRole('button', { name: 'Ansehen: Bestellung 0871, Station' });
    first.focus();
    first.blur();
    await act(async () => {
      await Promise.resolve();
    });

    rerender(status(PAPER_OUT, [second], 0, '2026-10-06T16:10:30.000Z'));

    expect(document.activeElement).toBe(document.body);
  });
});

describe('PrintStatusNotes: Stand unbekannt', () => {
  it('nennt statt des alten Stands „Druckzustand unbekannt seit“ mit der Uhrzeit des Restaurants', () => {
    const { container } = renderNotes(
      status(PAPER_OUT, [job(1), job(2), job(3), job(4)], 2),
      '2026-10-06T16:05:00.000Z',
    );

    expect(textOf(container)).toContain('Druckzustand unbekannt seit 18:05');
    expect(textOf(container)).not.toMatch(/Papier leer|Bestellung 087|weitere/);
    expect(screen.queryByRole('button', { name: OPEN_NAME })).toBeNull();
  });

  it('nennt den unbekannten Stand auch, solange noch nie einer da war', () => {
    const { container } = renderNotes(null, '2026-10-06T16:05:00.000Z');

    expect(textOf(container)).toContain('Druckzustand unbekannt seit 18:05');
  });
});

describe('PrintStatusNotes: keine eigene Ansage', () => {
  // Die Ansage steht in der Hülle außerhalb des Inhalts, der bei offenem Blatt inert ist.
  it('enthält keine Live-Region', () => {
    const { container } = renderNotes(status(PAPER_OUT, [job(1)]));

    expect(container.querySelector('[role="alert"], [role="status"], [aria-live]')).toBeNull();
  });
});

describe('PrintStatusAlert: Ansage', () => {
  function alerts(entries: () => { text: string; alert: boolean }[]): string[] {
    return entries()
      .filter((entry) => entry.alert)
      .map((entry) => entry.text);
  }

  it('steht als drängende Region von Anfang an im Baum, auch ohne Stand', () => {
    renderAlert(null);

    expect(screen.getByRole('alert')).toBeDefined();
  });

  // Die Seite fragt den Stand erst nach dem Einhängen ab: ein Hinweis erscheint immer in eine schon stehende Seite.
  it('sagt einen Hinweis beim Erscheinen drängend an', () => {
    const { rerender } = renderAlert(null);
    const said = recordLiveEntries();

    rerender(status(PAPER_OUT));

    expect(alerts(said).join(' ')).toContain('Drucker: Papier leer.');
  });

  it('sagt denselben Hinweis bei der nächsten Abfrage nicht noch einmal an', () => {
    const { rerender } = renderAlert(status(PAPER_OUT));
    const said = recordLiveEntries();

    rerender(status(PAPER_OUT, [], 0, '2026-10-06T16:10:30.000Z'));
    rerender(status(PAPER_OUT, [], 0, '2026-10-06T16:11:00.000Z'));

    expect(alerts(said)).toEqual([]);
  });

  it('sagt einen Wechsel des Hinweises an', () => {
    const { rerender } = renderAlert(status(PAPER_OUT));
    const said = recordLiveEntries();

    rerender(status(COVER_OPEN, [], 0, '2026-10-06T16:10:30.000Z'));

    expect(alerts(said).join(' ')).toContain('Drucker: Deckel offen.');
  });

  it('sagt einen neu wartenden Bon an', () => {
    const { rerender } = renderAlert(status(PAPER_OUT));
    const said = recordLiveEntries();

    rerender(status(PAPER_OUT, [job(6)], 0, '2026-10-06T16:10:30.000Z'));

    expect(alerts(said).join(' ')).toContain('Bestellung 0876: Station nicht gedruckt');
  });

  it('sagt nichts an, solange kein Stand da ist oder alles läuft, erst die Störung', () => {
    const said = recordLiveEntries();
    const { rerender } = renderAlert(null);
    rerender(status({ state: 'ok' }));
    expect(alerts(said)).toEqual([]);

    rerender(status(PAPER_OUT, [], 0, '2026-10-06T16:10:30.000Z'));

    expect(alerts(said).join(' ')).toContain('Drucker: Papier leer.');
  });

  it('sagt „und N weitere“ mit an, nicht nur sichtbar', () => {
    const { rerender } = renderAlert(null);
    const said = recordLiveEntries();

    rerender(status(COVER_OPEN, [job(1), job(2), job(3), job(4), job(5)], 2));

    expect(alerts(said).join(' ')).toContain('und 4 weitere');
  });

  it('sagt den unbekannten Stand an', () => {
    const { rerender } = renderAlert(status(PAPER_OUT));
    const said = recordLiveEntries();

    rerender(status(PAPER_OUT), '2026-10-06T16:05:00.000Z');

    expect(alerts(said).join(' ')).toContain('Druckzustand unbekannt seit 18:05');
  });

  it('hält die Ansage an, solange `paused` gilt, und sagt danach nur Neues', () => {
    const view = render(
      <PrintStatusAlert status={status(PAPER_OUT)} unknownSince={null} timezone={TIMEZONE} />,
    );
    const said = recordLiveEntries();

    view.rerender(
      <PrintStatusAlert
        status={status(COVER_OPEN)}
        unknownSince={null}
        timezone={TIMEZONE}
        paused
      />,
    );
    expect(alerts(said)).toEqual([]);

    view.rerender(
      <PrintStatusAlert status={status(COVER_OPEN)} unknownSince={null} timezone={TIMEZONE} />,
    );

    expect(alerts(said).join(' ')).toContain('Drucker: Deckel offen.');
  });

  it('sagt bei einem neu wartenden Bon nur ihn an, nicht die schon gesagten', () => {
    const first = job(1, 'station', 'cover_open');
    const { rerender } = renderAlert(status(COVER_OPEN, [first]));
    const said = recordLiveEntries();

    rerender(
      status(COVER_OPEN, [first, job(2, 'station', 'cover_open')], 0, '2026-10-06T16:10:30.000Z'),
    );

    const text = alerts(said).join(' ');
    expect(text).toContain('Bestellung 0872: Station nicht gedruckt');
    expect(text).not.toContain('Bestellung 0871');
  });

  it('sagt nichts an, wenn nur ein Eintrag wegfällt', () => {
    const second = job(2, 'station', 'cover_open');
    const { rerender } = renderAlert(status(COVER_OPEN, [job(1, 'station', 'cover_open'), second]));
    const said = recordLiveEntries();

    rerender(status(COVER_OPEN, [second], 0, '2026-10-06T16:10:30.000Z'));

    expect(alerts(said)).toEqual([]);
  });

  it('sagt eine geänderte Ursache eines Bons an, die anderen nicht', () => {
    const second = job(2, 'station', 'still_waiting');
    const { rerender } = renderAlert(
      status({ state: 'ok' }, [job(1, 'station', 'still_waiting'), second]),
    );
    const said = recordLiveEntries();

    rerender(
      status({ state: 'ok' }, [job(1, 'station', 'failed'), second], 0, '2026-10-06T16:10:30.000Z'),
    );

    const text = alerts(said).join(' ');
    expect(text).toContain('Bestellung 0871: Station nicht gedruckt');
    expect(text).not.toContain('Bestellung 0872');
  });

  it('sagt in der Übersicht den Weg über „Heute“ an und beim Seitenwechsel nichts neu', () => {
    const value = status({ state: 'ok' }, [job(1, 'station', 'failed')]);
    const said = recordLiveEntries();
    const view = render(
      <PrintStatusAlert status={null} unknownSince={null} timezone={TIMEZONE} page="orders" />,
    );

    view.rerender(
      <PrintStatusAlert status={value} unknownSince={null} timezone={TIMEZONE} page="orders" />,
    );
    expect(alerts(said).join(' ')).toContain('Unter „Heute“ noch einmal drucken.');

    view.rerender(
      <PrintStatusAlert status={value} unknownSince={null} timezone={TIMEZONE} page="today" />,
    );

    expect(alerts(said)).toHaveLength(1);
  });
});

describe('Im Betreiber-Zugriff (ADR 0075)', () => {
  const REVOKED = 'Drucker ist abgemeldet und druckt nicht mehr.';
  const value = status({ state: 'ok' }, [job(3, 'station', 'printer_revoked')]);

  // „Bon von Hand schreiben“ ist eine Anweisung an das Personal; der Betreiber steht nicht am Tresen.
  it('nennt der Hinweis zum abgemeldeten Drucker nur die Ursache', () => {
    render(
      <WriteLockProvider locked>
        <PrintStatusNotes status={value} timezone={TIMEZONE} onOpen={() => undefined} />
      </WriteLockProvider>,
    );

    const note = noteOf('Bestellung 0873: Station nicht gedruckt');
    expect(textOf(note)).toContain(REVOKED);
    expect(textOf(note)).not.toMatch(/von Hand|Inhaber/);
  });

  it('sagt die Ansage dasselbe', () => {
    render(
      <WriteLockProvider locked>
        <PrintStatusAlert status={value} unknownSince={null} timezone={TIMEZONE} />
      </WriteLockProvider>,
    );

    expect(textOf(screen.getByRole('alert'))).toBe(
      `Bestellung 0873: Station nicht gedruckt ${REVOKED}`,
    );
  });

  it.each([false, true])(
    'gilt auch im Blatt der Bestellung (wartet auf Quittieren: %s)',
    (waits) => {
      const { container } = render(
        <WriteLockProvider locked>
          <CopyStateNote
            copy="station"
            state={{ state: 'not_printed', reason: 'printer_revoked' }}
            timezone={TIMEZONE}
            waitsForAcknowledgement={waits}
          />
        </WriteLockProvider>,
      );

      expect(textOf(container)).toContain(REVOKED);
      expect(textOf(container)).not.toMatch(/von Hand|Inhaber/);
    },
  );
});
