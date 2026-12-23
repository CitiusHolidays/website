// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type ReactNode, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { RecordAction, RecordMenuAction } from "@/components/portal/record/RecordDocument";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { formatDisplayDate } from "@/lib/formatDate";
import { usePortalCardLayout, usePortalRowLayout } from "@/lib/portal/portalCardLayout";
import { PartFrame } from "../../PartFrame";
import { PartNotice, PartWaiting } from "../../PartNotice";
import { PlanState } from "../../PlanVersions";
import { usePartPlace } from "../../partPlace";
import { counted, figure, refusedWords } from "./checklistWords";
import {
  GridControls,
  ListEnd,
  MissingNotice,
  NobodyListed,
  OrderNotice,
  type PhoneView,
} from "./GridControls";
import { forMany, joined } from "./gridData";
import { phoneGroupChoice } from "./groupChoice";
import type { ItemCount } from "./ItemProgress";
import type { ServerList } from "./itemEdits";
import { MarkBar } from "./MarkBar";
import { PhoneItem, PhoneItems } from "./PhoneItems";
import { PhoneTravellers } from "./PhoneTravellers";
import { TravellerTable } from "./TravellerTable";
import type { Order } from "./useChecklist";
import type { ItemDesk } from "./useItemDesk";
import { useMarks } from "./useMarks";
import { type Selection, useSelection } from "./useSelection";
import { useTravellers } from "./useTravellers";

const MOST_NAMES = 4;

/** A phone has no room for how the list works: its rows say it. */
function helpWords(items: readonly ItemCount[], changed: boolean, phone: boolean) {
  const own = items.filter(({ kind }) => kind === "traveller").map(({ title }) => title);
  const ticks = own.length > MOST_NAMES ? counted(own.length, "item") : joined(own);
  const words = changed ? ["A draft changes the items: travellers do not see it yet."] : [];
  if (!phone) {
    words.unshift(
      ticks
        ? `Most behind first. Travellers tick ${ticks}, and you can correct a tick.`
        : "Most behind first."
    );
  }
  return words.join(" ");
}

interface PageProps {
  desk: ItemDesk;
  list: ServerList;
  onEdit: () => void;
}

/** The page's head and title, the same while the travellers are on their way. */
function Frame({
  children,
  desk,
  groupChoice,
  list,
  onEdit,
  order,
  tools,
}: PageProps & {
  children: ReactNode;
  /** On a phone the groups are in the menu. */
  groupChoice?: ReturnType<typeof phoneGroupChoice>;
  order?: Order;
  tools?: ReactNode;
}) {
  const phone = usePortalCardLayout();
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const takeBack = async () => {
    const agreed = await confirm({
      cancelLabel: "Leave it published",
      confirmLabel: "Take it back",
      message:
        "It goes from the travellers' app straight away. What they ticked is kept, and is back when you publish again.",
      title: "Take the checklist back from travellers?",
    });
    if (agreed) {
      await desk.takeAway().catch((cause: unknown) => toast.error(refusedWords(cause)));
    }
  };
  const edit: RecordAction = { id: "edit-items", label: "Edit the items", onSelect: onEdit };
  const actions: RecordMenuAction[] = [
    ...(groupChoice?.actions ?? []),
    ...(phone ? [edit] : []),
    { id: "take-back", label: "Take it back from travellers", onSelect: takeBack },
  ];
  const travelling = order && figure(order.travellers.length);
  return (
    <PartFrame
      actions={actions}
      chips={[
        ...(travelling ? [{ id: "travelling", label: `${travelling} travelling` }] : []),
        ...(groupChoice?.chips ?? []),
      ]}
      help={order ? helpWords(order.items, desk.changed, phone) : undefined}
      second={phone ? null : edit}
      state={
        <>
          <PlanState reading="published" />
          <span className="truncate tabular-nums">
            {counted(list.published?.length ?? 0, "item")}, {formatDisplayDate(list.publishedAt)}
          </span>
        </>
      }
      tools={tools}
    >
      {children}
    </PartFrame>
  );
}

/** What a phone lists: travellers, items, or the travellers of one item. */
function PhoneCards({
  item,
  onOpen,
  selection,
  view,
  ...shared
}: Parameters<typeof PhoneTravellers>[0] & {
  item: ItemCount | undefined;
  onOpen: (itemId: string) => void;
  selection: Selection;
  view: PhoneView;
}) {
  if (item) {
    return <PhoneItem {...shared} item={item} selection={selection} />;
  }
  return view === "items" ? (
    <PhoneItems items={shared.items} onOpen={onOpen} today={shared.today} />
  ) : (
    <PhoneTravellers {...shared} />
  );
}

/** What a phone shows now, and the way through its views. A choice made in one is let go in the next. */
function usePhoneView(items: readonly ItemCount[], selection: Selection) {
  const phone = usePortalCardLayout();
  const [view, setView] = useState<PhoneView>("travellers");
  const [itemId, setItemId] = useState<string | null>(null);
  const openItem = (next: string | null) => {
    selection.clear();
    setItemId(next);
  };
  const byItem = phone && view === "items";
  const item = byItem ? items.find(({ id }) => id === itemId) : undefined;
  return {
    item,
    /** Travellers are listed, and not the items. */
    listing: !byItem || item !== undefined,
    openItem,
    phone,
    setView: (next: PhoneView) => {
      openItem(null);
      setView(next);
    },
    view,
  };
}

/** The rows, as a table or as cards, with the bar for everyone chosen. */
function Rows({ item, onOpen, selection, view, ...shared }: Parameters<typeof PhoneCards>[0]) {
  const layout = usePortalRowLayout();
  const { items, marks, travellers } = shared;
  const many = items.filter(forMany);
  const cards = (
    <PhoneCards {...shared} item={item} onOpen={onOpen} selection={selection} view={view} />
  );
  const bar = (
    <div className="pb-4">
      <MarkBar
        inItem={Boolean(item)}
        items={item ? [item] : many}
        listed={travellers.ids.length}
        marks={marks}
        selection={selection}
      />
    </div>
  );
  return (
    <TravellerTable
      {...shared}
      bar={selection.ids.length > 0 ? bar : null}
      cards={layout === "table" ? null : cards}
      drawn={layout !== "cards"}
      grouped={travellers.groups.length > 1}
      selection={many.length > 0 ? selection : null}
    />
  );
}

/** The travellers by item: a table, or on a phone by traveller or by item. */
function Grid({ order, ...page }: PageProps & { order: Order }) {
  const { jobCardId } = usePartPlace();
  const today = useActiveLocalReferenceDate(true);
  const travellers = useTravellers(jobCardId, order);
  const marks = useMarks(jobCardId);
  const selection = useSelection(travellers.ids, travellers.shown);
  const { items } = order;
  const { item, listing, openItem, phone, setView, view } = usePhoneView(items, selection);
  return (
    <Frame
      {...page}
      groupChoice={phone && listing ? phoneGroupChoice(travellers) : undefined}
      order={order}
      tools={
        <GridControls
          inItem={Boolean(item)}
          listing={listing}
          onBack={() => openItem(null)}
          onView={setView}
          phone={phone}
          travellers={travellers}
          view={view}
        />
      }
    >
      <div className="not-empty:mb-3">
        {listing ? <MissingNotice travellers={travellers} /> : null}
      </div>
      {listing && travellers.ids.length === 0 ? (
        <NobodyListed travellers={travellers} />
      ) : (
        <Rows
          item={item}
          items={items}
          marks={marks}
          onOpen={openItem}
          selection={selection}
          today={today}
          travellers={travellers}
          view={view}
        />
      )}
      {listing ? <ListEnd travellers={travellers} /> : null}
      {listing && selection.ids.length === 0 ? <OrderNotice travellers={travellers} /> : null}
    </Frame>
  );
}

/** The published checklist: who is behind, and on what. The items are changed on a page of their own. */
export function TravellersPage({
  order,
  orderRefused,
  ...page
}: PageProps & { order: Order | null | undefined; orderRefused: Error | null }) {
  if (order) {
    return <Grid {...page} order={order} />;
  }
  return (
    <Frame {...page}>
      {orderRefused ? (
        <PartNotice title="The travellers cannot be listed">
          {refusedWords(orderRefused)}
        </PartNotice>
      ) : (
        <PartWaiting />
      )}
    </Frame>
  );
}
