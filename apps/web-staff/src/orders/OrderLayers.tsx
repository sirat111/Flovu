import { useEffect, type ReactNode } from 'react';
import type { PrinterState, ReprintNotice } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { OrderAmendApi } from '../api/orders';
import { AmendPage } from '../amend/AmendPage';
import type { OrderChangedBonApi } from '../api/order-changed-bon';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { AddressSheet } from './AddressSheet';
import { CancelSheet } from './CancelSheet';
import { ConfirmAdvanceDialog } from './ConfirmAdvanceDialog';
import { NoteSheet } from './NoteSheet';
import {
  ReprintNoticeDialog,
  reprintDoneText,
  type ReprintClosing,
} from '../amend/ReprintNoticeDialog';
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
  // Geänderten Bon anfordern; ohne sie bietet die Ansicht nach dem Speichern ihn nicht an.
  readonly changedBon?: OrderChangedBonApi;
  // Hinweisbalken des Betreiber-Zugriffs: Die Ansicht liegt über der ganzen Seite und trägt ihn deshalb selbst.
  readonly banner?: ReactNode;
}

export interface OrderLayersProps {
  readonly commands: ReturnType<typeof useOrderCommands>;
  // Der Pflicht-Hinweis schloss; `null`: Die Wahl ist sicher nicht protokolliert (`useDetailReprint`).
  readonly onReprintClosed: (orderId: string, closing: ReprintClosing) => void;
  // Der Server meldete beim Wählen einen neueren Stand des Pflicht-Hinweises.
  readonly onNoticeChanged: (orderId: string, notice: ReprintNotice) => void;
  // Die eigene Wahl im Pflicht-Hinweis ist unterwegs: Bis zur Antwort schließt ihn kein neu gelesenes Detail.
  readonly onReprintSending?: (sending: boolean) => void;
  readonly onReprintExpiredChange?: (expired: boolean) => void;
  // „Ändern“ schloss; dort kann über den Pflicht-Hinweis schon entschieden sein.
  readonly onAmendClosed: (closing?: ReprintClosing) => void;
  readonly amend: OrdersViewAmend | undefined;
  readonly timezone: string;
  readonly connection: ConnectionStatus;
  readonly onSessionExpired: () => void;
  readonly onShowAreaChoice: () => void;
  // Druckerzustand der Seite für den Satz zum Zettel nach einer Änderung; `null`, solange keiner da ist.
  readonly printer: PrinterState | null;
}

// Eine Ebene ohne Inhalt (der Weg, die Wahl zu protokollieren, fiel weg) schließt, statt Liste und Blatt unerreichbar
// zu lassen; das Blatt zeigt dann die Aufforderung (`useDetailReprint`).
function CloseNow({ onClose }: { readonly onClose: () => void }) {
  useEffect(() => {
    onClose();
  }, [onClose]);
  return null;
}

export function OrderLayers({
  commands,
  onReprintClosed,
  onNoticeChanged,
  onReprintSending,
  onReprintExpiredChange,
  onAmendClosed,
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
          onLeave={() => {
            onAmendClosed();
            commands.closeLayer();
          }}
          onDone={(closing) => {
            onAmendClosed(closing);
            commands.closeLayerSaying(amendClosedText(layer.target.orderNumber, closing));
          }}
          onShowAreaChoice={onShowAreaChoice}
          printer={printer}
          changedBon={amend.changedBon}
          banner={amend.banner}
          {...(amend.previewDelayMs === undefined ? {} : { previewDelayMs: amend.previewDelayMs })}
          {...(amend.searchDelayMs === undefined ? {} : { searchDelayMs: amend.searchDelayMs })}
        />
      );
    case 'reprint':
      // Nur geöffnet, wenn die Wahl protokolliert werden kann (`reprintNotices`). Die Adresse kommt aus dem Detail des
      // Servers.
      if (amend?.changedBon === undefined) return <CloseNow onClose={commands.closeLayer} />;
      return (
        <ReprintNoticeDialog
          api={amend.changedBon}
          orderId={layer.target.id}
          orderNumber={layer.target.orderNumber}
          notice={layer.notice}
          newAddress={layer.address}
          {...(layer.intro === undefined ? {} : { intro: layer.intro })}
          onDecided={(closing, info) => {
            onReprintClosed(layer.target.id, closing);
            // Was der Dialog schon angesagt hat, sagt die Übersicht nicht noch einmal.
            if (info?.said === true) commands.closeLayer();
            else commands.closeLayerSaying(reprintDoneText(closing, info?.copies));
          }}
          onNoticeChanged={(notice) => onNoticeChanged(layer.target.id, notice)}
          {...(onReprintSending === undefined ? {} : { onSending: onReprintSending })}
          onExpiredChange={onReprintExpiredChange}
          // Derselbe Storno wie im Detailblatt: Grund-Blatt, Befehl und Schlüssel. Zurück daraus bringt den Hinweis
          // wieder, denn der Server meldet ihn weiter. Läuft ein Befehl, sagt der Hinweis „Bitte warten“ selbst.
          onCancelOrder={(trigger) =>
            commands.openEnd('cancel', layer.target, trigger, null, 'silent')
          }
          cancelBlockedReason={blockedReason}
          blockedSaid={layerSaid}
          onBlockedTap={commands.sayIfBlocked}
          onSessionExpired={onSessionExpired}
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

// Was die Übersicht nach „Fertig“ auf der Änderungsseite sagt: Ist die Bestellung inzwischen storniert oder beendet,
// das statt „geändert“ — mit Nummer, denn die Übersicht zeigt viele Bestellungen.
function amendClosedText(orderNumber: string, closing: ReprintClosing | undefined): string {
  if (closing === 'order_cancelled') return `Bestellung ${orderNumber} ist storniert.`;
  if (closing === 'order_ended') return `Bestellung ${orderNumber} ist abgeschlossen.`;
  return `Bestellung ${orderNumber} geändert.`;
}
