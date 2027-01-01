// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { VISA_LIMITS, VISA_NOTICE, visaCheckAge } from "@convex/lib/visaGuidance";
import { Input, Textarea } from "@/components/portal/PortalModalForm";
import { useActiveIndiaReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { PartNotice } from "../travellerApp/PartNotice";
import type { Guide } from "./destinationWords";
import type { GuideEditor } from "./guideEditor";
import { type VisaText, visaField } from "./guideText";

/** The visa part as it is saved, which says who put in its day. */
export type Checker = Guide["draft"]["visa"];

/** How many days ago it was checked, once it is time to check it again. */
export function useVisaAge(checkedOn: string) {
  const today = useActiveIndiaReferenceDate(checkedOn !== "");
  return visaCheckAge(checkedOn, today);
}

function checkedHelp({ checkedOn }: VisaText, saved: Checker) {
  if (!checkedOn) {
    return "Needed before you can publish. Travellers see this date.";
  }
  const name = saved?.checkedOn === checkedOn ? saved.checkedBy : undefined;
  return `${name ? `Checked by ${name}. ` : ""}Travellers see the visa desk and the date.`;
}

/** What a traveller needs for the visa, in the office's own words, and the day it was last checked. */
export function VisaFields({
  age,
  checker,
  editor,
  messageOf,
  onInside,
  visa,
}: {
  /** Days since the check, once they are too many. */
  age: number | null;
  checker: Checker;
  editor: GuideEditor;
  messageOf: (field: string) => string;
  onInside: (field: string | null) => void;
  visa: VisaText;
}) {
  const field = (name: keyof VisaText) => ({
    error: messageOf(visaField(name)),
    fieldKey: visaField(name),
    onBlur: () => onInside(null),
    onChange: (value: string) =>
      editor.change((now) => ({ ...now, visa: { ...now.visa, [name]: value } })),
    onFocus: () => onInside(visaField(name)),
    value: visa[name],
  });
  return (
    <div className="grid @[40rem]/fields:grid-cols-2 grid-cols-1 items-start gap-x-5 gap-y-4">
      {age === null ? null : (
        <div className="@[40rem]/fields:col-span-2">
          <PartNotice title={`This was checked ${age} days ago`}>
            Check it with the embassy again, then put in the new day and publish. Travellers still
            read it with the old day.
          </PartNotice>
        </div>
      )}
      <Input {...field("forTravellersWith")} autoComplete="off" label="For travellers with" />
      <Input {...field("howLong")} autoComplete="off" label="How long it takes" />
      <Textarea
        {...field("documents")}
        className="portal-field field-sizing-content min-h-22 resize-none"
        help={`One on each line, up to ${VISA_LIMITS.documents}`}
        label="Documents"
        rows={3}
      />
      <Textarea
        {...field("whereToApply")}
        className="portal-field field-sizing-content min-h-11 resize-none"
        help="A link starts with https://"
        label="Where to apply"
        rows={1}
      />
      <Input
        {...field("checkedOn")}
        help={checkedHelp(visa, checker)}
        label="Last checked with the embassy"
        type="date"
      />
      <p className="@[40rem]/fields:col-span-2 text-pretty text-brand-muted text-sm">
        Travellers always read under it: “{VISA_NOTICE}”
      </p>
    </div>
  );
}
