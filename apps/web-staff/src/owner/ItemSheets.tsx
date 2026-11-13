import type { MaintenanceItem, OrderingMenu } from '@fluvo/schemas';
import { ArchiveSheet } from './ArchiveSheet';
import type { ChoiceSource } from './ChoicesSection';
import type { BusyIngredient } from './IngredientsSheet';
import { ItemSheet, type ItemPlan, type ItemSheetProps } from './ItemSheet';
import { LegalSheet } from './LegalSheet';
import { allItems } from './menu-page';

type ForwardedProps = Pick<
  ItemSheetProps,
  | 'item'
  | 'categories'
  | 'blockedReason'
  | 'said'
  | 'onChange'
  | 'onBlocked'
  | 'onClose'
  | 'onDraftChange'
  | 'onSave'
  | 'onAskArchive'
  | 'onExtra'
  | 'onChoice'
  | 'draft'
  | 'onDraft'
  | 'initialFailure'
>;

interface ItemSheetsProps extends ForwardedProps {
  readonly menu: OrderingMenu | null;
  // Rückfrage „von der Karte nehmen?“ für das Gericht im Blatt, mit der Meldung eines gescheiterten Versuchs.
  readonly archiveAsk: { readonly error: string | null } | null;
  // Warnung „Rechtliche Angaben ändern?“ mit dem, was danach geschickt wird, und der Meldung eines Versuchs.
  readonly legalAsk: { readonly plan: ItemPlan; readonly error: string | null } | null;
  // Warum Ändern gerade nicht geht (Verbindung, eine laufende Änderung).
  readonly why: string | null;
  readonly facts: ReadonlyMap<string, MaintenanceItem> | null;
  readonly busy: BusyIngredient | null;
  // Gericht, für das gerade eine Änderung läuft; `new` beim Anlegen.
  readonly itemBusy: string | null;
  readonly sheetFocus: string | undefined;
  readonly onConfirmArchive: () => void;
  readonly onArchiveBack: () => void;
  readonly onConfirmLegal: (plan: ItemPlan) => void;
  readonly onLegalBack: () => void;
}

// Andere Gerichte auf der Karte mit Wahlgruppen, von denen „Übernehmen von“ kopieren kann (ADR 0055).
function choiceSourcesFor(menu: OrderingMenu | null, itemId: string): readonly ChoiceSource[] {
  if (menu === null) return [];
  return allItems(menu)
    .filter((item) => item.id !== itemId && item.choice_groups.length > 0)
    .map((item) => ({ id: item.id, name: item.name, groups: item.choice_groups }));
}

// Das Blatt eines Gerichts oder eine seiner Rückfragen davor; immer nur eins davon ist offen.
export function ItemSheets({
  menu,
  item,
  archiveAsk,
  legalAsk,
  why,
  said,
  onBlocked,
  onConfirmArchive,
  onArchiveBack,
  onConfirmLegal,
  onLegalBack,
  facts,
  busy,
  itemBusy,
  sheetFocus,
  ...forwarded
}: ItemSheetsProps) {
  if (archiveAsk !== null) {
    return (
      <ArchiveSheet
        name={item.name}
        why={why}
        error={archiveAsk.error}
        said={said}
        onConfirm={onConfirmArchive}
        onBack={onArchiveBack}
        onBlocked={onBlocked}
      />
    );
  }
  if (legalAsk !== null) {
    return (
      <LegalSheet
        name={legalAsk.plan.name}
        lines={legalAsk.plan.legal?.lines ?? []}
        why={why}
        error={legalAsk.error}
        said={said}
        onConfirm={() => onConfirmLegal(legalAsk.plan)}
        onBack={onLegalBack}
        onBlocked={onBlocked}
      />
    );
  }
  const category =
    menu === null
      ? null
      : (menu.categories.find((c) => c.items.some((i) => i.id === item.id)) ?? null);
  return (
    <ItemSheet
      key={item.id}
      item={item}
      categoryName={category?.name ?? null}
      categories={forwarded.categories}
      categoryId={category?.id ?? null}
      facts={facts?.get(item.id) ?? null}
      blockedReason={forwarded.blockedReason}
      busy={busy?.itemId === item.id ? busy : null}
      anyBusy={busy !== null || itemBusy !== null}
      saving={itemBusy === item.id}
      said={said}
      onChange={forwarded.onChange}
      onBlocked={onBlocked}
      onClose={forwarded.onClose}
      onDraftChange={forwarded.onDraftChange}
      onSave={forwarded.onSave}
      onAskArchive={forwarded.onAskArchive}
      onExtra={forwarded.onExtra}
      onChoice={forwarded.onChoice}
      choiceSources={choiceSourcesFor(menu, item.id)}
      draft={forwarded.draft}
      onDraft={forwarded.onDraft}
      initialFailure={forwarded.initialFailure}
      {...(sheetFocus === undefined ? {} : { initialFocusKey: sheetFocus })}
    />
  );
}
