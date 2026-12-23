import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import type { OperatorPermission } from '@fluvo/schemas';
import { SheetHead } from '../SheetHead';
import {
  ACCESS_REASON_ID,
  BlockedLine,
  PageAccessReason,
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
