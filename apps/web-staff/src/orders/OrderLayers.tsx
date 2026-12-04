import type { PrinterState } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { OrderAmendApi } from '../api/orders';
import { AmendPage } from '../amend/AmendPage';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { AddressSheet } from './AddressSheet';
import { CancelSheet } from './CancelSheet';
import { ConfirmAdvanceDialog } from './ConfirmAdvanceDialog';
import { NoteSheet } from './NoteSheet';
import { TimeSheet } from './TimeSheet';
import type { useOrderCommands } from './use-order-commands';

// Ebenen der Übersicht über Liste und Detailblatt (Grund-Blatt, Adresse, Notiz, Zeit, „Bestellung ändern“,
// Rückfrage): je offener Ebene genau eine, geführt von `useOrderCommands`. Ein Sperr-Grund wird in der Ebene
// angesagt, die gerade oben liegt.

export interface OrdersViewAmend {
  readonly orders: OrderAmendApi;
  // Karte, Orte und Vorschau: dieselben Lesewege wie auf „Neue Bestellung“.
  readonly ordering: NewOrderApi;
  // Tipp-Pausen; hereingereicht, damit Tests ohne echte Wartezeit prüfen.
  readonly previewDelayMs?: number;
  readonly searchDelayMs?: number;
}

export interface OrderLayersProps {
  readonly commands: ReturnType<typeof useOrderCommands>;
  readonly amend: OrdersViewAmend | undefined;
  readonly timezone: string;
  readonly connection: ConnectionStatus;
  readonly onSessionExpired: () => void;
  readonly onShowAreaChoice: () => void;
  // Druckerzustand der Seite für den Satz zum Zettel nach einer Änderung; `null`, solange keiner da ist.
  readonly printer: PrinterState | null;
}

export function OrderLayers({
  commands,
  amend,
  timezone,
  connection,
  onSessionExpired,
  onShowAreaChoice,
  printer,
}: OrderLayersProps) {
  const { layer, lock, blockedSaid } = commands;
  if (layer === null) return null;
  const blockedReason = lock.blockedReason ?? null;
  const layerSaid = blockedSaid?.where === 'layer' ? blockedSaid : null;
  switch (layer.kind) {
    case 'end':
      return (
        <CancelSheet
          kind={layer.endKind}
          target={layer.target}
          detail={layer.detail}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={layerSaid}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onConfirm={commands.confirmEnd}
        />
      );
    case 'address':
      return (
        <AddressSheet
          target={layer.target}
          detail={layer.detail}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={layerSaid}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onSave={commands.saveAddress}
        />
      );
    case 'note':
      return (
        <NoteSheet
          target={layer.target}
          detail={layer.detail}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={layerSaid}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onSave={commands.saveNote}
        />
      );
    case 'time':
      if (amend === undefined) return null;
      return (
        <TimeSheet
          api={amend.orders}
          target={layer.target}
          timezone={timezone}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={layerSaid}
          onBlockedTap={commands.sayIfBlocked}
          onBack={commands.closeLayer}
          onSessionExpired={onSessionExpired}
          onSave={commands.saveTime}
        />
      );
    case 'amend':
      if (amend === undefined) return null;
      return (
        <AmendPage
          key={layer.target.id}
          api={amend.ordering}
          order={layer.detail}
          timezone={timezone}
          connection={connection}
          blockedSaid={layerSaid}
          onSessionExpired={onSessionExpired}
          onSend={commands.sendAmend}
          onLeave={commands.closeLayer}
          onDone={() => commands.finishAmend(layer.target.orderNumber)}
          onShowAreaChoice={onShowAreaChoice}
          printer={printer}
          {...(amend.previewDelayMs === undefined ? {} : { previewDelayMs: amend.previewDelayMs })}
          {...(amend.searchDelayMs === undefined ? {} : { searchDelayMs: amend.searchDelayMs })}
        />
      );
    case 'confirm':
      return (
        <ConfirmAdvanceDialog
          target={layer.target}
          busy={layer.busy}
          failure={layer.failure}
          blockedReason={blockedReason}
          blockedSaid={layerSaid}
          onConfirm={commands.confirmAdvance}
          onCancel={commands.closeLayer}
        />
      );
  }
}
