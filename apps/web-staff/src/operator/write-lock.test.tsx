import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import type { OperatorPermission } from '@fluvo/schemas';
import { SheetHead } from '../SheetHead';
import {
  ACCESS_REASON_ID,
  BlockedLine,
  LockedHere,
  PageAccessReason,
  PageAccessScope,
  SheetReasonScope,
  useBlockedReasonId,
  useInOperatorAccess,
  useReadOnlyField,
  useTimedRequests,
  useWriteLock,
  useWriteLockReasonId,
  WRITE_LOCK_REASON,
  WriteLockProvider,
} from './write-lock';

// Sperre im Betreiber-Zugriff (ADR 0075): offen ist nur, was der Server mit der Sitzung als Befugnis nennt. „Darf
// ändern“ und „ist im Zugriff“ sind zweierlei: Auch mit Befugnis fragt nichts im Takt. Der Grund steht sichtbar bei dem,
// was gesperrt ist — im Inhaber-Bereich einmal unter dem Seitentitel, in dessen Blättern im Kopf, in der Annahme direkt
// am Ort — und nie zeigt ein Verweis ins Leere.

afterEach(cleanup);

function Locked({ permission }: { readonly permission?: OperatorPermission }) {
  const why = useWriteLock(permission);
  return <output aria-label={permission ?? 'ohne'}>{why ?? 'offen'}</output>;
}

function access(
  children: ReactNode,
  options: {
    readonly permissions?: readonly OperatorPermission[];
    readonly reasonOnPage?: boolean;
  } = {},
) {
  return render(
    <WriteLockProvider locked {...options}>
      {children}
    </WriteLockProvider>,
  );
}

const read = (name: string) => screen.getByRole('status', { name }).textContent;

describe('Sperre je Befugnis', () => {
  it('öffnet genau, was die Sitzung als Befugnis nennt', () => {
    access(
      <>
        <Locked permission="orders" />
        <Locked permission="menu" />
      </>,
      { permissions: ['orders'] },
    );

    expect(read('orders')).toBe('offen');
    expect(read('menu')).toBe('Im Betreiber-Zugriff gesperrt.');
  });

  it('sperrt eine Stelle ohne genannte Befugnis, auch wenn alle Befugnisse da sind', () => {
    access(<Locked />, {
      permissions: [
        'orders',
        'menu',
        'delivery_zones',
        'offers',
        'opening_hours',
        'receipt',
        'tenant_profile',
      ],
    });

    expect(read('ohne')).toBe(WRITE_LOCK_REASON);
  });

  it('sperrt alles, wenn der Server keine Befugnisse nennt', () => {
    access(<Locked permission="orders" />);

    expect(read('orders')).toBe(WRITE_LOCK_REASON);
  });

  it('sperrt außerhalb des Zugriffs nichts', () => {
    render(
      <>
        <Locked />
        <Locked permission="orders" />
      </>,
    );

    expect(read('ohne')).toBe('offen');
    expect(read('orders')).toBe('offen');
  });
});

describe('Im Zugriff, unabhängig von der Befugnis', () => {
  function State() {
    const inAccess = useInOperatorAccess();
    const timed = useTimedRequests();
    const readOnly = useReadOnlyField(false);
    return <output aria-label="stand">{`${inAccess} ${timed} ${readOnly}`}</output>;
  }

  it('fragt auch mit Befugnis nichts im Takt', () => {
    access(<State />, { permissions: ['orders'] });

    expect(read('stand')).toBe('true false true');
  });

  it('gibt ein Feld nur mit seiner Befugnis frei, und auch dann nicht, solange etwas läuft', () => {
    function Field({ busy }: { readonly busy: boolean }) {
      const readOnly = useReadOnlyField(busy, 'offers');
      return <output aria-label={busy ? 'läuft' : 'ruht'}>{String(readOnly)}</output>;
    }
    const fields = (
      <>
        <Field busy={false} />
        <Field busy />
      </>
    );
    const { unmount } = access(fields, { permissions: ['offers'] });
    expect(read('ruht')).toBe('false');
    expect(read('läuft')).toBe('true');
    unmount();

    access(fields, { permissions: ['menu'] });
    expect(read('ruht')).toBe('true');
  });

  it('gilt außerhalb des Zugriffs nicht', () => {
    render(<State />);

    expect(read('stand')).toBe('false true false');
  });
});

describe('Ort des Grunds', () => {
  function Act({ why }: { readonly why?: string }) {
    const lock = useWriteLock();
    const reason = why ?? lock;
    const describedBy = useBlockedReasonId(reason, 'am-ort');
    const shared = useWriteLockReasonId(reason);
    return (
      <>
        <BlockedLine why={reason} id="am-ort" />
        <button type="button" aria-describedby={describedBy} data-shared={shared}>
          Tun
        </button>
      </>
    );
  }

  const button = () => screen.getByRole('button', { name: 'Tun' });
  function target(): HTMLElement {
    const id = button().getAttribute('aria-describedby') ?? '';
    const found = document.querySelectorAll<HTMLElement>(`[id="${id}"]`);
    expect(found).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error('Ziel fehlt');
    return only;
  }

  it('steht ohne gemeinsame Stelle am Ort, in der Farbe eines Hinweises und nicht rot', () => {
    access(<Act />);

    expect(target().textContent).toBe(WRITE_LOCK_REASON);
    expect(target().className).toBe('blocked blocked--info');
    expect(button().dataset['shared']).toBeUndefined();
  });

  it('steht im Inhaber-Bereich einmal unter dem Seitentitel; der Ort wiederholt ihn nicht', () => {
    access(
      <>
        <PageAccessReason />
        <Act />
      </>,
      { reasonOnPage: true },
    );

    expect(target().id).toBe(ACCESS_REASON_ID);
    expect(target().closest('.note--info')).not.toBeNull();
    expect(screen.getAllByText(WRITE_LOCK_REASON)).toHaveLength(1);
  });

  it('steht in einem Blatt des Inhaber-Bereichs in dessen Kopf', () => {
    access(
      <>
        <PageAccessReason />
        <SheetReasonScope>
          <div role="dialog" aria-label="Blatt">
            <SheetHead titleId="titel" title="Blatt" onBack={() => undefined} />
            <Act />
          </div>
        </SheetReasonScope>
      </>,
      { reasonOnPage: true },
    );

    expect(target().closest('[role="dialog"]')).not.toBeNull();
    expect(target().textContent).toBe(WRITE_LOCK_REASON);
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);
  });

  it('nennt außerhalb des Zugriffs nichts', () => {
    render(
      <>
        <PageAccessReason />
        <Act />
      </>,
    );

    expect(document.body.textContent).toBe('Tun');
    expect(button().hasAttribute('aria-describedby')).toBe(false);
  });

  it('lässt andere Gründe rot am Ort stehen', () => {
    access(<Act why="Offline: geht gerade nicht." />, { reasonOnPage: true });

    expect(target().className).toBe('blocked');
    expect(target().textContent).toBe('Offline: geht gerade nicht.');
  });
});

describe('Seite, die an einer Befugnis hängt', () => {
  function Act({
    name,
    permission,
  }: {
    readonly name: string;
    readonly permission?: OperatorPermission;
  }) {
    const why = useWriteLock(permission);
    const ownId = `grund-${name}`;
    return (
      <LockedHere why={why} id={ownId}>
        <button type="button" aria-describedby={useBlockedReasonId(why, ownId)}>
          {name}
        </button>
      </LockedHere>
    );
  }

  const page = (
    <PageAccessScope permission="offers">
      <PageAccessReason detail="Angebote kannst du ansehen, aber nicht ändern." />
      <Act name="offen" permission="offers" />
      <Act name="gesperrt" />
      <SheetReasonScope>
        <div role="dialog" aria-label="Blatt">
          <SheetHead titleId="titel" title="Blatt" onBack={() => undefined} />
          <Act name="im Blatt offen" permission="offers" />
          <Act name="im Blatt gesperrt" />
        </div>
      </SheetReasonScope>
    </PageAccessScope>
  );
  const reasonOf = (name: string) => {
    const id = screen.getByRole('button', { name }).getAttribute('aria-describedby');
    if (id === null) return null;
    const found = document.querySelectorAll<HTMLElement>(`[id="${id}"]`);
    expect(found).toHaveLength(1);
    return found[0] ?? null;
  };

  it('trägt mit der Befugnis keinen Grund unter dem Titel und keinen im Kopf ihrer Blätter', () => {
    access(page, { permissions: ['offers'], reasonOnPage: true });

    expect(document.getElementById(ACCESS_REASON_ID)).toBeNull();
    expect(document.querySelector('.sheet__access')).toBeNull();
    expect(screen.queryByText(/ansehen, aber nicht ändern/)).toBeNull();
    expect(reasonOf('offen')).toBeNull();
    expect(reasonOf('im Blatt offen')).toBeNull();
  });

  it('nennt den Grund einzelner gesperrter Handlungen dann direkt am Ort', () => {
    access(page, { permissions: ['offers'], reasonOnPage: true });

    for (const name of ['gesperrt', 'im Blatt gesperrt']) {
      expect(reasonOf(name)?.textContent).toBe(WRITE_LOCK_REASON);
      expect(reasonOf(name)?.className).toBe('blocked blocked--info');
    }
  });

  it('bleibt ohne die Befugnis, wie sie ist: Grund unter dem Titel und im Kopf des Blatts', () => {
    access(page, { permissions: ['menu'], reasonOnPage: true });

    for (const name of ['offen', 'gesperrt']) expect(reasonOf(name)?.id).toBe(ACCESS_REASON_ID);
    for (const name of ['im Blatt offen', 'im Blatt gesperrt']) {
      expect(reasonOf(name)?.closest('[role="dialog"]')).not.toBeNull();
    }
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);
  });

  it('nennt außerhalb des Zugriffs nichts', () => {
    render(page);

    expect(document.body.textContent).not.toContain(WRITE_LOCK_REASON);
    expect(screen.queryByText(/ansehen, aber nicht ändern/)).toBeNull();
    for (const name of ['offen', 'gesperrt', 'im Blatt offen', 'im Blatt gesperrt']) {
      expect(reasonOf(name)).toBeNull();
    }
  });
});

describe('Zweiter Satz einer ganz gesperrten Seite', () => {
  it('steht unter dem Sperrgrund im selben Hinweis', () => {
    access(
      <PageAccessReason detail="Personen und Geräte kannst du ansehen, aber nicht ändern." />,
      { permissions: ['offers'], reasonOnPage: true },
    );

    const note = document.getElementById(ACCESS_REASON_ID);
    expect(note?.querySelector('b')?.textContent).toBe(WRITE_LOCK_REASON);
    expect(note?.querySelector('span')?.textContent).toBe(
      'Personen und Geräte kannst du ansehen, aber nicht ändern.',
    );
  });

  it('fehlt, wo die Seite keinen nennt', () => {
    access(<PageAccessReason />, { reasonOnPage: true });

    expect(document.getElementById(ACCESS_REASON_ID)?.textContent).toBe(WRITE_LOCK_REASON);
  });
});
