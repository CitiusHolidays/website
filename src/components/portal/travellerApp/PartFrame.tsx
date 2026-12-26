// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import {
  type RecordAction,
  RecordActionButton,
  type RecordChip,
  RecordHeader,
  type RecordMenuAction,
  RecordPageHead,
  RecordTitle,
} from "@/components/portal/record/RecordDocument";
import { type PartPlace, usePartPlace } from "./partPlace";
import { type SaveState, SaveText } from "./SaveText";
import { travellerAppHref } from "./travellerAppAddress";
import { followTravellerAppLink } from "./useTravellerAppAddress";
import { ChoiceHead, useVersionChoice } from "./VersionChoice";

const VIEWS = [
  { label: "Edit", value: "edit" },
  { label: "On the phone", value: "phone" },
] as const;

interface PartFrameProps {
  /** Commands that belong behind "More". They need the head of a full page. */
  actions?: RecordMenuAction[];
  children: ReactNode;
  /** Facts under the title of a full page, after the client's name. */
  chips?: RecordChip[];
  /** Someone else changed what is written here: a version is chosen in `noticeRef` before anything else. */
  choosing?: boolean;
  /** One or two sentences: where this comes from and what it does for the traveller. */
  help?: ReactNode;
  /** The one filled button. Leave it out when it belongs to a form inside the part. */
  main?: RecordAction | null;
  /** The notice with both versions, for `choosing`. */
  noticeRef?: RefObject<HTMLElement | null>;
  /** The traveller's screen this part changes: a PhoneFrame. */
  phone?: ReactNode;
  /** A switch above the phone, for example VersionToggle. */
  phoneSwitch?: ReactNode;
  save?: SaveState;
  /** An outlined button beside the main one. */
  second?: RecordAction | null;
  /** The part's own state: a PlanState badge. */
  state?: ReactNode;
  /** Switches beside the title, for example which group this is about. */
  tools?: ReactNode;
}

/** The step back above a part that has the page: to the list on a phone, to the part beside it if not. */
function PartPageHead({
  actions,
  main,
  place,
  save,
  second,
  state,
}: Pick<PartFrameProps, "actions" | "main" | "save" | "second" | "state"> & { place: PartPlace }) {
  const { full, jobCardId, jobCode, part, title } = place;
  return (
    <RecordPageHead>
      <RecordHeader
        actions={actions}
        area="Job Cards"
        areaHref="/portal/job-cards"
        code={title}
        edited={save ? <SaveText save={save} /> : undefined}
        main={main}
        noun="part"
        second={second}
        state={state}
        trail={{
          href: travellerAppHref(jobCardId, full ? part : null),
          label: jobCode,
          onClick: followTravellerAppLink,
        }}
      />
    </RecordPageHead>
  );
}

/** The part's name beside the list, with its state and buttons on the same line where they fit. */
function PartSectionHead({
  help,
  main,
  save,
  second,
  state,
  title,
}: Pick<PartFrameProps, "help" | "main" | "save" | "second" | "state"> & { title: string }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-1 basis-64">
        <h3 className="font-heading font-semibold text-base text-brand-dark">{title}</h3>
        {help ? <PartHelp>{help}</PartHelp> : null}
        {state || save ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[length:var(--portal-meta-size)] text-brand-muted">
            {state}
            {save ? <SaveText save={save} /> : null}
          </div>
        ) : null}
      </div>
      {main || second ? (
        <div className="flex flex-wrap gap-2">
          {second ? <RecordActionButton action={second} key={second.id} second /> : null}
          {main ? <RecordActionButton action={main} key={main.id} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function PartHelp({ children, underChips = false }: { children: ReactNode; underChips?: boolean }) {
  return (
    <div
      className={`max-w-prose text-pretty text-brand-muted text-sm ${underChips ? "mt-3" : "mt-1"}`}
    >
      {children}
    </div>
  );
}

/**
 * One part of the Traveller app: its head, its content, and the phone screen it changes. Beside the
 * list it is a section; opened large or on a phone it has a page head with the way back. The content
 * stays mounted when the screen turns or the part is made larger, so nothing typed is lost.
 */
export function PartFrame({
  actions,
  children,
  chips = [],
  choosing = false,
  help,
  main: ownMain,
  noticeRef,
  phone,
  phoneSwitch,
  save: ownSave,
  second,
  state,
  tools,
}: PartFrameProps) {
  const place = usePartPlace();
  const [view, setView] = useState<"edit" | "phone">("edit");
  const noNotice = useRef(null);
  const choice = useVersionChoice(noticeRef ?? noNotice, () => setView("edit"));
  const { main, save } = choosing ? choice : { main: ownMain, save: ownSave };
  const { full, jobName, page, title } = place;
  const facts = full ? [{ id: "client", label: jobName }, ...chips] : chips;
  return (
    <div className="@container/part" data-testid="traveller-app-part">
      {page ? (
        <ChoiceHead choosing={choosing}>
          <PartPageHead
            actions={actions}
            main={main}
            place={place}
            save={save}
            second={second}
            state={state}
          />
        </ChoiceHead>
      ) : null}
      <div
        className={`grid grid-cols-1 gap-8 ${page ? "@3xl/part:pt-7 pt-6" : "pt-5"} ${phone ? "@[44rem]/part:grid-cols-[minmax(0,1fr)_16.75rem] @[64rem]/part:grid-cols-[minmax(0,1fr)_19rem]" : ""}`}
      >
        <div className="min-w-0">
          {page ? (
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3.5">
              <div className="min-w-0">
                <RecordTitle chips={facts} title={title} />
                {help ? <PartHelp underChips={facts.length > 0}>{help}</PartHelp> : null}
              </div>
              {tools}
            </div>
          ) : (
            <>
              <PartSectionHead
                help={help}
                main={main}
                save={save}
                second={second}
                state={state}
                title={title}
              />
              {tools ? <div className="mt-3">{tools}</div> : null}
            </>
          )}
          {phone ? (
            <div className="mt-3.5 @[44rem]/part:hidden">
              <PortalViewToggle
                fill
                label={`${title}: edit it or see it on the phone`}
                onChange={setView}
                options={VIEWS}
                value={view}
              />
            </div>
          ) : null}
          <div className={`pt-5 ${phone && view === "phone" ? "@max-[44rem]/part:hidden" : ""}`}>
            {children}
          </div>
        </div>
        {phone ? (
          <PhoneColumn hidden={view === "edit"} phoneSwitch={phoneSwitch}>
            {phone}
          </PhoneColumn>
        ) : null}
      </div>
    </div>
  );
}

/** The phone stays in view while a long part scrolls beside it. */
function PhoneColumn({
  children,
  hidden,
  phoneSwitch,
}: {
  children: ReactNode;
  hidden: boolean;
  phoneSwitch: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={`@[44rem]/part:sticky @[44rem]/part:top-[calc(var(--portal-chrome-height)+5rem)] @max-[44rem]/part:-mt-3 self-start justify-self-center ${hidden ? "@max-[44rem]/part:hidden" : ""}`}
    >
      <div
        className={
          phoneSwitch
            ? "mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
            : "sr-only"
        }
      >
        <h4 className="whitespace-nowrap font-semibold text-brand-dark text-sm" id={id}>
          On the phone
        </h4>
        {phoneSwitch}
      </div>
      {children}
    </section>
  );
}
