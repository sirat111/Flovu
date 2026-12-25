import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { AmendPageProps } from '../amend/AmendPage';
import { AmendHead } from '../amend/AmendHead';
import { PartMissing } from '../late/PartMissing';
import { focusUnlessElsewhere } from '../late/part-focus';
import { useOrderPages } from '../late/use-order-pages';
import { SheetLiveNote } from '../live/SheetLiveNote';

// „Bestellung ändern“ über der Übersicht. Die Ansicht selbst kommt erst nach dem Start der App; bis dahin steht ihr Rahmen
// mit Zwischenstand oder Meldung da. Ohne eigenen Eintrag im Verlauf: Es ist noch nichts getippt, die Zurück-Geste
// schließt Ansicht und Blatt, und die fertige Ansicht legt ihren Eintrag selbst an.

export function AmendScreen(props: AmendPageProps) {
  const { state, load } = useOrderPages();
  useLayoutEffect(load, [load]);
  // Eigener Titel, solange die Ansicht offen ist (WCAG 2.4.2); die Bestellnummer ist kein Personendatum.
  const orderNumber = props.order.order_number;
  useEffect(() => {
    const before = document.title;
    document.title = `Bestellung ${orderNumber} ändern · flovu`;
    return () => {
      document.title = before;
    };
  }, [orderNumber]);
  if (state.kind === 'ready') {
    const { AmendPage } = state.module;
    return <AmendPage {...props} />;
  }
  return <AmendFrame {...props} missing={state.kind === 'failed'} onRetry={load} />;
}

function AmendFrame({
  order,
  connection,
  banner,
  missing,
  onLeave,
  onShowAreaChoice,
  onRetry,
}: AmendPageProps & { readonly missing: boolean; readonly onRetry: () => void }) {
  const titleId = useId();
  const waitId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!missing) focusUnlessElsewhere(headingRef.current);
  }, [missing]);
  return (
    <section className="amend app-shell--fixed-height" aria-labelledby={titleId}>
      {banner}
      <AmendHead
        orderNumber={order.order_number}
        titleId={titleId}
        headingRef={headingRef}
        {...(missing ? {} : { describedBy: waitId })}
        onBack={onLeave}
        onLogo={() => {
          onLeave();
          onShowAreaChoice();
        }}
      />
      <SheetLiveNote headingRef={headingRef} />
      <div className="empty">
        {missing ? (
          <PartMissing
            title="„Ändern“ lädt gerade nicht."
            heading="h3"
            connection={connection}
            meanwhile="Bis dahin den Zettel in der Küche von Hand ergänzen."
            openIn="Übersicht"
            onRetry={onRetry}
          />
        ) : (
          <p id={waitId}>Einen Moment…</p>
        )}
      </div>
    </section>
  );
}
