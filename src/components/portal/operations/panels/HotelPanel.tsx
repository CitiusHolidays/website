"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { Button } from "@/components/ui/application-button";
import { type Departure, groupName, tripThing } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import type { Hotel } from "../useHotels";
import { useTripGroups } from "../useTrip";
import { PanelForm, PanelMessage, type TripPanelProps, useSave } from "./panelParts";
import { useSaveAgain } from "./useSaveAgain";
import { YES_NO, yesNo } from "./yesNo";

const TEXTS = [
  "address",
  "checkInDate",
  "checkOutDate",
  "city",
  "mapPlace",
  "name",
  "phone",
  "specialInstructions",
  "travellerNote",
] as const;

function draftFrom(hotel: Hotel | null, trip: Departure) {
  return {
    address: hotel?.address ?? "",
    checkInDate: hotel?.checkInDate ?? trip.startDate ?? "",
    checkOutDate: hotel?.checkOutDate ?? trip.endDate ?? "",
    city: hotel?.city ?? trip.destination,
    earlyCheckIn: yesNo(hotel?.earlyCheckIn ?? false),
    lateCheckout: yesNo(hotel?.lateCheckout ?? false),
    mapPlace: hotel?.mapPlace ?? "",
    name: hotel?.name ?? "",
    phone: hotel?.phone ?? "",
    specialInstructions: hotel?.specialInstructions ?? "",
    travelBatchId: (hotel ? hotel.travelBatchId : trip.travelBatchId) ?? "",
    travellerNote: hotel?.travellerNote ?? "",
  };
}
type Draft = ReturnType<typeof draftFrom>;

function HotelForm({ hotel, trip }: { hotel: Hotel | null; trip: Departure }) {
  const { finish } = useOperations();
  const { confirm } = usePortalConfirm();
  const create = useMutation(api.crm.ops.createHotel);
  const update = useSaveAgain(useClashMutation(api.crm.ops.updateHotel), ({ hotelId }) => hotelId);
  const remove = useMutation(api.crm.ops.removeHotel);
  const groups = useTripGroups(trip.jobCardId) ?? [];
  const save = useSave();
  const [before] = useState(() => draftFrom(hotel, trip));
  const [draft, setDraft] = useState(before);
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(before));
  const set = (name: keyof Draft) => (value: string) =>
    setDraft((now) => ({ ...now, [name]: value }));
  const rooms = tripThing("rooms", trip);
  const send = async () => {
    const { earlyCheckIn, lateCheckout, ...texts } = draft;
    const isSaved = await save.run(async () => {
      if (!hotel) {
        const { id } = await create({ ...texts, jobCardId: trip.jobCardId });
        if (earlyCheckIn === "yes" || lateCheckout === "yes") {
          await update({
            earlyCheckIn: earlyCheckIn === "yes",
            hotelId: id,
            lateCheckout: lateCheckout === "yes",
          });
        }
        return;
      }
      await update({
        ...texts,
        earlyCheckIn: earlyCheckIn === "yes",
        hotelId: hotel.id,
        lateCheckout: lateCheckout === "yes",
        seen: Object.fromEntries(
          TEXTS.filter((name) => before[name] !== draft[name]).map((name) => [name, before[name]])
        ),
      });
    });
    if (isSaved) {
      finish({ message: `${draft.name} is saved.`, next: rooms });
    }
  };
  const askDelete = async () => {
    if (!hotel) {
      return;
    }
    const agreed = await confirm({
      confirmLabel: "Delete",
      danger: true,
      message: `${hotel.name} leaves this trip.`,
      title: "Delete this hotel?",
    });
    if (agreed && (await save.run(() => remove({ hotelId: hotel.id })))) {
      finish({ message: `${hotel.name} is deleted.`, next: rooms });
    }
  };
  return (
    <PanelForm
      extra={
        hotel ? (
          <Button
            className="ml-auto"
            disabled={save.busy}
            onClick={askDelete}
            type="button"
            variant="danger"
          >
            Delete
          </Button>
        ) : null
      }
      label="Save"
      onSave={send}
      save={save}
    >
      <h3 className="ops-panel-say">{hotel ? "Change the hotel" : "Add a hotel"}</h3>
      <div className="ops-grid">
        <Input fieldKey="name" label="Hotel" onChange={set("name")} required value={draft.name} />
        <Input fieldKey="city" label="City" onChange={set("city")} value={draft.city} />
        <Input
          fieldKey="phone"
          label="Phone"
          onChange={set("phone")}
          type="tel"
          value={draft.phone}
        />
        {groups.length > 1 ? (
          <Select
            fieldKey="travelBatchId"
            label="Who stays here"
            onChange={set("travelBatchId")}
            options={[
              { label: "Everybody", value: "" },
              ...groups.flatMap((group) =>
                group.travelBatchId
                  ? [{ label: groupName(group), value: String(group.travelBatchId) }]
                  : []
              ),
            ]}
            value={draft.travelBatchId}
          />
        ) : null}
        <Input
          fieldKey="checkInDate"
          label="Check in"
          onChange={set("checkInDate")}
          type="date"
          value={draft.checkInDate}
        />
        <Input
          fieldKey="checkOutDate"
          label="Check out"
          onChange={set("checkOutDate")}
          type="date"
          value={draft.checkOutDate}
        />
        <div className="col-span-full">
          <Textarea
            fieldKey="specialInstructions"
            label="Notes for the hotel"
            onChange={set("specialInstructions")}
            value={draft.specialInstructions}
          />
        </div>
      </div>
      <details className="ops-fold">
        <summary>Address, early and late, note for travellers</summary>
        <div className="ops-grid">
          <Input
            fieldKey="address"
            label="Address"
            onChange={set("address")}
            value={draft.address}
          />
          <Input
            fieldKey="mapPlace"
            label="Place on the map"
            onChange={set("mapPlace")}
            value={draft.mapPlace}
          />
          <Select
            fieldKey="earlyCheckIn"
            label="Early check in"
            onChange={set("earlyCheckIn")}
            options={YES_NO}
            value={draft.earlyCheckIn}
          />
          <Select
            fieldKey="lateCheckout"
            label="Late check out"
            onChange={set("lateCheckout")}
            options={YES_NO}
            value={draft.lateCheckout}
          />
          <div className="col-span-full">
            <Textarea
              fieldKey="travellerNote"
              label="Note travellers see in the app"
              onChange={set("travellerNote")}
              value={draft.travellerNote}
            />
          </div>
        </div>
      </details>
    </PanelForm>
  );
}

export function HotelPanel({ id, trip }: TripPanelProps) {
  const hotel = useQuery(api.crm.ops.getHotelListRow, id === "new" ? "skip" : { hotelId: id });
  if (id !== "new" && !hotel) {
    return (
      <PanelMessage busy={hotel === undefined}>
        {hotel === undefined ? "Opening…" : "This hotel is not here any more."}
      </PanelMessage>
    );
  }
  return <HotelForm hotel={hotel ?? null} trip={trip} />;
}
