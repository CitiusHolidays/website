"use client";

import { useState } from "react";
import { type PlanReading, VersionToggle } from "../travellerApp/PlanVersions";
import { DestinationScreen } from "../travellerApp/parts/destination/DestinationScreen";
import type { Guide } from "./destinationWords";
import { type GuideText, readableContent } from "./guideText";

/** The page in the traveller's hand: what is being written, or what they read now. */
export function GuidePhone({
  photo,
  published,
  text,
}: {
  photo: Guide["photo"];
  published: Guide["published"];
  text: GuideText;
}) {
  const [reading, setReading] = useState<PlanReading>("draft");
  const page = reading === "draft" ? readableContent(text) : published;
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="font-semibold text-brand-dark text-sm">On the phone</h3>
        <VersionToggle onChange={setReading} value={reading} />
      </div>
      <DestinationScreen
        caption={page ? undefined : "Travellers have no such screen until this page is published."}
        page={page}
        photo={page ? (photo?.path ?? null) : null}
      />
    </>
  );
}
