import type { QuoteLine } from '@fluvo/schemas';
import { CreateSheetView, type CreateSheet } from './CreateSheet';
import { DiscardSheet } from './DiscardSheet';
import { ManualTotalSheet } from './ManualTotalSheet';
import type { ItemOnMenu, MenuEntry } from './menu-entries';
import type { DraftLine, OrderDraft, PieceGroup } from './order-draft';
import { pieceAmountsOf } from './piece-amounts';
import { PositionSheet } from './PositionSheet';
import type { FocusTarget } from './use-draft-focus';
import type { ManualTotalFacts, useManualTotal } from './use-manual-total';
import type { OrderPreviewState } from './use-order-preview';
import type { usePositionSheet } from './use-position-sheet';

// Offenes Blatt der Seite „Neue Bestellung“: Rückfrage bei fehlendem Namen, vor dem Verwerfen, oder eine
// Position (Extras, Notiz). `create`: die eine Rückfrage vor dem Anlegen (Mindestbestellwert und leere
// Felder). `total`: „Gesamtpreis ändern“ mit den Beträgen beim Öffnen.
export type DraftSheet =
  | CreateSheet
  | 'discard'
  | { readonly pieces: PieceGroup }
  | { readonly total: ManualTotalFacts }
  | null;

export function createSheetOf(sheet: DraftSheet): CreateSheet | null {
  return typeof sheet === 'object' && sheet !== null && 'kind' in sheet ? sheet : null;
}

export function sheetGroupOf(sheet: DraftSheet): PieceGroup | null {
  return typeof sheet === 'object' && sheet !== null && 'pieces' in sheet ? sheet.pieces : null;
}

export function sheetTotalOf(sheet: DraftSheet): ManualTotalFacts | null {
  return typeof sheet === 'object' && sheet !== null && 'total' in sheet ? sheet.total : null;
}

// Das Positionsblatt: die Stücke eines Gerichts, das gezeigte Stück und sein Eintrag in der Karte.
interface OpenPieces {
  readonly group: PieceGroup | null;
  readonly line: DraftLine | undefined;
  readonly entry: MenuEntry | undefined;
  readonly handlers: ReturnType<typeof usePositionSheet>;
}

// Das offene Blatt. Eigener `key` je Blatt: Rückfrage und Verwerfen stehen an derselben Stelle; ein neues
// Blatt wird neu eingehängt, der Fokus geht auf seine Überschrift.
export function DraftSheets({
  sheet,
  draft,
  preview,
  serverLines,
  notice,
  menuItems,
  pieces,
  pieceCombo = null,
  manualTotal,
  createSheetActionsOf,
  setSheet,
  requestFocus,
  onDiscard,
}: {
  readonly sheet: DraftSheet;
  readonly draft: OrderDraft;
  readonly preview: OrderPreviewState;
  readonly serverLines: readonly QuoteLine[] | null;
  readonly notice: string | null;
  readonly menuItems: ReadonlyMap<string, ItemOnMenu>;
  readonly pieces: OpenPieces;
  // Die Stücke im Blatt gehören zu einer gewählten Kombi; `null`: frei.
  readonly pieceCombo?: {
    readonly name: string;
    readonly applied: boolean;
    readonly carried?: boolean;
  } | null;
  readonly manualTotal: ReturnType<typeof useManualTotal>;
  readonly createSheetActionsOf: (sheet: CreateSheet) => {
    readonly onConfirm: () => void;
    readonly onBack: () => void;
    readonly onDismiss: () => void;
  };
  readonly setSheet: (sheet: DraftSheet) => void;
  readonly requestFocus: (target: FocusTarget) => void;
  readonly onDiscard: () => void;
}) {
  const createSheet = createSheetOf(sheet);
  if (createSheet !== null) {
    return (
      <CreateSheetView key="create" sheet={createSheet} {...createSheetActionsOf(createSheet)} />
    );
  }
  const { group, line, entry } = pieces;
  if (group !== null && line !== undefined && entry !== undefined) {
    return (
      <PositionSheet
        // Je Gericht ein Blatt: Beim Stückwechsel bleibt es eingehängt, Fokus und Tipp-Schutz bleiben. Die
        // Berührung gilt nicht für das nächste Gericht, dazwischen ist das Blatt zu.
        key={group.itemId}
        item={entry.item}
        variant={entry.variant}
        categoryName={menuItems.get(entry.item.id)?.categoryName ?? ''}
        group={group}
        line={line}
        preview={preview}
        amounts={pieceAmountsOf(
          draft,
          group,
          serverLines,
          preview.kind === 'ready' && preview.preview.quote.goods.ok
            ? preview.preview.quote.goods.item_totals
            : [],
        )}
        notice={notice}
        combo={pieceCombo}
        {...pieces.handlers}
      />
    );
  }
  const total = sheetTotalOf(sheet);
  if (total !== null) {
    return (
      <ManualTotalSheet
        key="total"
        initialCents={total.payableCents}
        withDeliveryFee={total.deliveryFeeCents !== null}
        facts={manualTotal.current}
        sumState={manualTotal.sumState}
        isSet={draft.manualTotalCents !== null}
        onApply={manualTotal.apply}
        onRevert={manualTotal.revert}
        onDismiss={manualTotal.dismiss}
      />
    );
  }
  if (sheet !== 'discard') return null;
  return (
    <DiscardSheet
      key="discard"
      draft={draft}
      onConfirm={() => {
        setSheet(null);
        onDiscard();
      }}
      onBack={() => {
        setSheet(null);
        requestFocus(draft.submission.kind === 'editing' ? 'discard' : 'retry');
      }}
    />
  );
}
