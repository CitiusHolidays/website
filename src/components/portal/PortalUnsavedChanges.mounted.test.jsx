import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState } from "react";

const PORTAL_DIR = import.meta.dir;
const SOURCE_FILE = /\.(js|jsx|ts|tsx)$/;
const nothing = () => undefined;
/** How often a form asked its page to close it. */
let closes = 0;
const closed = () => {
  closes += 1;
};
const allowed = () => true;
const NONE = [];

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/queries",
});

const SOURCE = {
  code: "Q-0043",
  id: "query-1",
  label: "Q-0043",
  sourceType: "query",
  teamAreas: ["sales"],
};
const ANSWERS = {
  "crm/commercialFiles:listForEntryPoint": {
    items: [],
    nextCursor: null,
    sourceOptions: [SOURCE],
    total: 0,
    writableSources: [SOURCE],
  },
};

const PLAN_STOP = {
  endTime: null,
  id: "coaches",
  mapPlace: null,
  meetingPoint: null,
  note: null,
  place: "Coaches leave",
  time: "08:30",
};
const DAY_PLANS = {
  plans: [
    {
      draft: {
        days: [{ date: "2027-01-16", stops: [PLAN_STOP], title: "Gulmarg" }],
        id: "draft-1",
        revision: 4,
        text: null,
        title: "Kashmir",
        updatedAt: 1000,
        updatedByName: null,
      },
      groupCode: null,
      lastVersion: 0,
      published: null,
      readerCount: 0,
      travelBatchId: null,
      travelEndDate: "2027-01-16",
      travellerCount: 90,
      travelStartDate: "2027-01-16",
    },
  ],
  proposalText: "",
};
/** The day plan and a destination page save by themselves, so only a refused save leaves work that leaving would lose. */
const refuse = () => Promise.reject(new Error("Not reached"));

ANSWERS["crm/dayPlans:editor"] = DAY_PLANS;
ANSWERS["crm/tripContacts:list"] = [];
ANSWERS["crm/travellerAppParts:flights"] = {
  clashing: { count: 0, travellers: [] },
  flights: [],
  groups: [],
  travelling: 0,
  without: { count: 0, travellers: [] },
};
ANSWERS["crm/jobCards:getCommandCenter"] = {
  destinationCover: null,
  jobCard: { clientName: "Himadri Seeds", destination: "Kashmir" },
};
ANSWERS["crm/destinationGuides:forTrip"] = {
  choices: [{ id: "guide-1", published: true, title: "Kashmir" }],
  chosenId: "guide-1",
  note: "",
  page: { photo: null, published: { intro: "", sections: [], title: "Kashmir" }, tripCount: 1 },
  suggestedId: "guide-1",
};
ANSWERS["crm/tripPhotos:listForJob"] = {
  batches: NONE,
  trip: {
    focus: { x: 0.5, y: 0.5 },
    height: 1440,
    path: "/trip-photo/lake.webp",
    placeholder: "",
    width: 2560,
  },
};
const TOUR = {
  canCompose: true,
  clientName: "Himadri Seeds",
  destination: "Kashmir",
  jobCardId: "job-1",
  jobCode: "JC/1",
  travelEndDate: "2027-01-18",
  travelStartDate: "2027-01-14",
};
ANSWERS["crm/postTourFeedback:getJobContext"] = TOUR;
ANSWERS["crm/postTourReports:workspace"] = null;
ANSWERS["crm/travellerChecklists:editor"] = {
  draft: [
    { dueDate: "2026-12-15", id: "photo-id", kind: "traveller", note: null, title: "Photo ID" },
  ],
  published: null,
  publishedAt: null,
  revision: 1,
  updatedAt: 1000,
  updatedByName: "Asha Rao",
};
const GUIDE = {
  draft: { intro: "", matches: [], sections: [], title: "Kashmir" },
  hasUnpublishedChanges: true,
  id: "guide-1",
  photo: null,
  published: null,
  publishedAt: null,
  revision: 1,
  tripCount: 0,
  trips: [],
  updatedAt: 1000,
  updatedByName: "Asha Rao",
};
const REMOVE = { id: "remove", label: "Remove this page", onSelect: nothing };
ANSWERS["customerTripInvites:listForJobCard"] = {
  canInvite: true,
  rows: [
    {
      appAccess: "none",
      delivery: null,
      fullName: "Asha Rao",
      invite: null,
      inviteBlockedReason: null,
      isMinor: false,
      travellerId: "traveller-1",
    },
  ],
};
ANSWERS["customerTripAccess:listForJobCard"] = {
  canChange: true,
  open: [
    {
      fromInvite: false,
      name: "Oma",
      role: "organizer",
      since: 1000,
      travellerId: null,
      tripId: "trip-1",
    },
  ],
  taken: NONE,
};
ANSWERS["customerTripInviteEmails:preview"] = {
  paused: true,
  phoneWithoutCountryCode: NONE,
  recipientCount: 1,
  skipped: NONE,
};
const makeInvites = async ({ invites }) =>
  invites.map(({ travellerId }) => ({ expiresAt: 1, inviteId: "invite-1", travellerId }));
const TRIP = { jobCardId: "jobCards_1" };
const PASSPORT = [new File(["x"], "passport.jpg")];
/** The server that has not answered yet, so the passports are still on their way. */
const noAnswer = () => new Promise(() => undefined);
const MUTATIONS = {
  "crm/dayPlans:saveDraft": refuse,
  "crm/destinationGuides:saveDraft": refuse,
  "crm/tripPassports:startDrop": noAnswer,
  "customerTripInvites:createInvites": makeInvites,
};
const PAGES = {
  "crm/ops:listHotels": [
    {
      address: "",
      checkInDate: "",
      checkOutDate: "",
      city: "",
      createdAt: "2026-12-01T00:00:00.000Z",
      id: "hotel-1",
      mapPlace: "",
      name: "Lake Resort",
      phone: "",
      travelBatchId: null,
      travellerNote: "",
    },
  ],
};

ANSWERS["crm/passportNameScans:getScanAvailability"] = {
  boundFolderId: null,
  canRebind: false,
  connection: "connected",
};
ANSWERS["crm/passportNameScans:getLatestScan"] = null;
ANSWERS["crm/tripSacredPlaces:forTrip"] = { hasEndDate: true, siteIds: NONE };

const parts = {};

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of [
    "Element",
    "Event",
    "File",
    "FocusEvent",
    "HTMLAnchorElement",
    "HTMLButtonElement",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
    "SVGElement",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.ResizeObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    addListener: nothing,
    matches: String(media).includes("1024px"),
    media: String(media),
    removeEventListener: nothing,
    removeListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvex: () => ({}),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) => MUTATIONS[getFunctionName(reference)] ?? (async () => undefined),
    usePaginatedQuery: (reference) => ({
      loadMore: nothing,
      results: PAGES[getFunctionName(reference)] ?? NONE,
      status: "Exhausted",
    }),
    useQueries: (asked) =>
      Object.fromEntries(
        Object.entries(asked).map(([key, { query }]) => [key, ANSWERS[getFunctionName(query)]])
      ),
    useQuery: (reference, args) =>
      args === "skip" ? undefined : ANSWERS[getFunctionName(reference)],
    useQuery_experimental: ({ query }) => ({
      data: ANSWERS[getFunctionName(query)],
      status: "success",
    }),
  }));
  mock.module("./record/recordKinds", () => ({
    RECORD_DEFINITIONS: { query: { Document: RecordWithOneSection, listOrder: () => NONE } },
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("./EntityModal"),
    import("./PortalConfirmDialog"),
    import("./PortalToast"),
    import("./SaveViewDialog"),
    import("./PortalUnsavedChanges"),
    import("./record/RecordDocument"),
    import("./record/RecordDrawerProvider"),
    import("./record/RecordSection"),
    import("./workspace/modals/CommercialFilesModal"),
    import("./workspace/modals/FlightImportModal"),
    import("./workspace/modals/PassengerImportModal"),
    import("./workspace/officeCheckIn/OfficeCheckInParts"),
    import("./operations/OperationsProvider"),
    import("./operations/useTripDrops"),
    import("@/lib/portal/pageLeave").catch(() => ({})),
    import("next/dist/shared/lib/hooks-client-context.shared-runtime"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
    import("./destinations/AddDestinationDialog"),
    import("./travellerApp/parts/destination/SacredPlaces"),
    import("./operations/people/PeoplePanels"),
    import("./operations/people/peopleState"),
    import("./operations/operationsContext"),
    import("./postTour/TravelerFeedbackPanel"),
    import("./travel/externalTourManagers/ProfileAssignments"),
    import("./workspace/modals/sheetInPanel"),
    import("./travellerApp/parts/day-plan/PlanDialog"),
    import("./record/SidePanelForm"),
    import("./destinations/DestinationEditor"),
    import("./postTour/PostTourFeedbackWorkspace").then((page) => ({
      PostTourFeedbackWorkspace: page.default,
    })),
    import("./travellerApp/partPlace"),
    import("./travellerApp/parts/contacts/ContactsPart"),
    import("./travellerApp/parts/hotels-flights/HotelsFlightsPart"),
    import("./travellerApp/parts/day-plan/DayPlanPart"),
    import("./travellerApp/parts/photo/PhotoPart"),
    import("./travellerApp/parts/announcements/AnnouncementsPart"),
    import("./travellerApp/parts/checklist/ChecklistPart"),
    import("./travellerApp/parts/destination/DestinationPart"),
    import("./travellerApp/parts/invites/InvitesPart"),
  ]);
  const [, , , , { default: SaveViewDialog }] = loaded;
  const [
    { default: ContactsPart },
    { default: HotelsFlightsPart },
    { default: DayPlanPart },
    { default: PhotoPart },
    { default: AnnouncementsPart },
    { default: ChecklistPart },
    { default: DestinationPart },
    { default: InvitesPart },
  ] = loaded.slice(-8);
  Object.assign(parts, ...loaded, {
    AnnouncementsPart,
    ChecklistPart,
    ContactsPart,
    DayPlanPart,
    DestinationPart,
    HotelsFlightsPart,
    InvitesPart,
    PhotoPart,
    SaveViewDialog,
  });
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});
/** Undone after each test, a failed one too: a form left open would answer for the next. */
const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    // biome-ignore lint/performance/noAwaitInLoops: the page is taken down in order.
    await cleanup();
  }
  document.body.replaceChildren();
});

const settle = (ms = 20) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
async function until(seen, tries = 100) {
  await settle();
  if (!seen() && tries > 0) {
    await until(seen, tries - 1);
  }
}

function named(name, scope = document) {
  return [...scope.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent.trim()) === name
  );
}

async function press(name, scope) {
  await until(() => named(name, scope));
  await act(async () => named(name, scope).click());
  await settle();
}
/** Answers the question. It can come a moment after what raised it, so it is looked for every time. */
async function reply(name) {
  await until(() => question() && named(name, question()));
  expect(question()).not.toBeNull();
  await act(async () => named(name, question()).click());
  await settle();
}

/** The first plain text field on screen, or the one with this label. */
function textField(label) {
  return [...document.querySelectorAll("input, textarea")].find(
    (field) =>
      !(field.disabled || field.readOnly) &&
      field.getAttribute("aria-hidden") !== "true" &&
      ["text", "textarea"].includes(field.type) &&
      (!label || [...field.labels].some((entry) => entry.textContent.startsWith(label)))
  );
}

async function type(label) {
  await until(() => textField(label));
  const field = textField(label);
  const { prototype } = field.matches("textarea") ? HTMLTextAreaElement : HTMLInputElement;
  await act(() => {
    field.focus();
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, "Typed");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

async function chooseFile(file = new File(["x"], "guests.xlsx")) {
  await until(() => document.querySelector('input[type="file"]'));
  const input = document.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
}

/** The browser here does not say that it is online, and the pages take that for offline. */
async function goOnline() {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  cleanups.push(() => Reflect.deleteProperty(navigator, "onLine"));
  await act(async () => window.dispatchEvent(new Event("online")));
}

/** No link is made offline. */
async function makeLink() {
  await goOnline();
  await press("Make 1 link");
  await until(() => document.body.textContent.includes("shown only now"));
}

/** A photo that passes every check and then finds no line to the server. */
async function choosePhoto() {
  const { createImageBitmap } = globalThis;
  globalThis.createImageBitmap = async () => ({ close: nothing, height: 1440, width: 2560 });
  cleanups.push(() => {
    globalThis.createImageBitmap = createImageBitmap;
  });
  const start = new Uint8Array([0xff, 0xd8, 0xff]);
  await chooseFile(Object.assign(new Blob([start]), { name: "lake.jpg" }));
  await until(() => document.body.textContent.includes("The upload was cut off"));
}

async function movePoint() {
  const point = () => document.querySelector('[role="slider"]');
  await until(point);
  await act(async () =>
    point().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }))
  );
}

const FIELDS = [{ label: "Contact Person", name: "contact" }];
const VALUES = { contact: "" };

function SectionInPlace() {
  return (
    <parts.RecordSection
      edit={{ fields: FIELDS, save: async () => ({ ok: true }), values: VALUES }}
      facts={NONE}
      title="Client"
    />
  );
}

function RecordWithOneSection() {
  return (
    <>
      <parts.RecordTitle title="Client q-1" />
      <SectionInPlace />
    </>
  );
}

function StaffForm() {
  const [form, setForm] = useState({});
  const patchForm = (patch) => setForm((current) => ({ ...current, ...patch }));
  return (
    <parts.EntityModal
      access={{ roles: ["Admin"], staffId: "staff_1" }}
      close={closed}
      error=""
      form={form}
      has={allowed}
      isSaving={false}
      modal="query"
      patchForm={patchForm}
      pendingExpenseProofFiles={NONE}
      pendingProposalFiles={NONE}
      pendingQueryFiles={NONE}
      queries={NONE}
      submit={nothing}
      updateForm={(field, value) => patchForm({ [field]: value })}
    />
  );
}

function OfficeForm() {
  const [reason, setReason] = useState("");
  return (
    <parts.OfficeDialog busy={false} onClose={closed} open>
      <OfficeReason onChange={setReason} reason={reason} />
    </parts.OfficeDialog>
  );
}

function OfficeReason({ onChange, reason }) {
  parts.useReportUnsavedChanges(Boolean(reason));
  return (
    <input aria-label="Reason" onChange={(event) => onChange(event.target.value)} value={reason} />
  );
}

function PlanForm() {
  const [reason, setReason] = useState("");
  return (
    <parts.PlanDialog
      busy={false}
      closeLabel="Cancel"
      error={null}
      help={null}
      onClose={closed}
      onSubmit={nothing}
      open
      submitLabel="Start"
      title="Start a plan?"
      unsaved={reason !== ""}
    >
      <label>
        Reason
        <input onChange={(event) => setReason(event.target.value)} value={reason} />
      </label>
    </parts.PlanDialog>
  );
}

function ShortForm() {
  const [reason, setReason] = useState("");
  return (
    <parts.SidePanelForm
      onClose={closed}
      open
      save={nothing}
      saveLabel="Save"
      savingLabel="Saving…"
      title="Give a reason"
      unsaved={reason !== ""}
    >
      <label>
        Reason
        <input onChange={(event) => setReason(event.target.value)} value={reason} />
      </label>
    </parts.SidePanelForm>
  );
}

function TypedInOperations() {
  return (
    <parts.SearchParamsContext value={NO_PARAMS}>
      <parts.OperationsProvider>
        <OperationsReason />
      </parts.OperationsProvider>
    </parts.SearchParamsContext>
  );
}
function PassportsOnTheirWay() {
  const { add, of } = parts.useTripDrops();
  return (
    <>
      <button onClick={() => add(TRIP, PASSPORT)} type="button">
        Add passports
      </button>
      {of(TRIP)?.total ? <p>Sending passports</p> : null}
    </>
  );
}
function OperationsReason() {
  const [reason, setReason] = useState("");
  return <OfficeReason onChange={setReason} reason={reason} />;
}

const NO_PARAMS = new URLSearchParams();
const NOTES_VIEW = new URLSearchParams("view=managers");
const PLAN_PLACE = {
  full: true,
  jobCardId: "job-1",
  jobCode: "JC/1",
  jobName: "Himadri Seeds",
  page: true,
  part: "day-plan",
  title: "Day plan",
};

const ROUTER = { prefetch: nothing, push: nothing };

function TravellerAppPart({ part }) {
  const { [part]: Part, AppRouterContext, PartPlaceContext, SearchParamsContext } = parts;
  return (
    <AppRouterContext value={ROUTER}>
      <SearchParamsContext value={NO_PARAMS}>
        <PartPlaceContext value={PLAN_PLACE}>
          <Part />
        </PartPlaceContext>
      </SearchParamsContext>
    </AppRouterContext>
  );
}

const planStop = () => document.querySelector("[data-stop-id=coaches] button[aria-expanded]");

const checklistItem = () => document.querySelector("[data-item-id=photo-id] button[aria-expanded]");

const editClient = async () => {
  await press("Edit client");
  await type("Contact Person");
};

/**
 * Everything that asks before closing: where it does so, how to show it and how to change it. Back closes
 * a `panel` and leaves its page where it is.
 */
const GUARDED = [
  {
    change: () => type("Client / Company"),
    file: "entityModal/EntityModalShell.js",
    panel: true,
    show: () => <StaffForm />,
  },
  {
    change: () => type(),
    file: "SaveViewDialog.js",
    panel: true,
    show: () => <parts.SaveViewDialog onClose={closed} onSave={nothing} open />,
  },
  {
    address: "?open=query&id=q-1",
    change: editClient,
    file: "record/RecordDrawerFrame.tsx",
    show: () => (
      <parts.RecordDrawerProvider workspace={{ allowed: true, modal: null }}>
        <p>List</p>
      </parts.RecordDrawerProvider>
    ),
  },
  {
    address: "?view=managers&open=tourFeedback&id=job-1",
    change: () => type("Comments"),
    file: "record/RecordDrawerFrame.tsx",
    name: "a team note about a tour",
    show: () => (
      <parts.SearchParamsContext value={NOTES_VIEW}>
        <parts.PostTourFeedbackWorkspace />
      </parts.SearchParamsContext>
    ),
  },
  { change: editClient, file: "record/useRecordEdit.ts", show: () => <SectionInPlace /> },
  {
    change: async () => {
      await press("Add files");
      await type("Upload note");
    },
    file: "workspace/modals/CommercialFilesModal.tsx",
    panel: true,
    show: () => (
      <parts.CommercialFilesModal
        close={closed}
        form={{ entityId: "query-1", entryPoint: "query" }}
        modal="commercialFiles"
      />
    ),
  },
  {
    change: chooseFile,
    file: "workspace/modals/PassengerImportModal.tsx",
    panel: true,
    show: () => (
      <parts.PassengerImportModal
        close={closed}
        commitPassengerImport={nothing}
        jobCards={NONE}
        open
        previewPassengerImport={nothing}
      />
    ),
  },
  {
    change: chooseFile,
    file: "workspace/modals/FlightImportModal.tsx",
    panel: true,
    show: () => (
      <parts.FlightImportModal close={closed} commitFlightImport={nothing} jobCards={NONE} open />
    ),
  },
  {
    change: () => type(),
    drop: "Leave",
    file: "operations/OperationsProvider.tsx",
    keep: "Stay",
    show: () => <TypedInOperations />,
  },
  {
    change: () => press("Add passports"),
    drop: "Leave",
    file: "operations/useTripDrops.ts",
    keep: "Stay",
    show: () => <PassportsOnTheirWay />,
  },
  {
    change: () => type(),
    file: "workspace/officeCheckIn/OfficeCheckInParts.tsx",
    panel: true,
    show: () => <OfficeForm />,
  },
  {
    change: async () => {
      // Offline alone makes the page ask. Here it has to ask because the save was refused.
      await goOnline();
      await until(planStop);
      await act(async () => planStop().click());
      await type("What happens");
      await until(() => document.body.textContent.includes("Your changes are still here."));
      expect(document.body.textContent).toContain("Your changes are still here.");
    },
    file: "travellerApp/parts/day-plan/usePlanDesk.ts",
    show: () => <TravellerAppPart part="DayPlanPart" />,
  },
  {
    change: async () => {
      await press("Add a contact");
      await type("Name");
    },
    file: "record/useRecordEdit.ts",
    name: "a trip's contact",
    show: () => <TravellerAppPart part="ContactsPart" />,
  },
  {
    change: async () => {
      await press("Edit Lake Resort");
      await type("Address");
    },
    file: "record/useRecordEdit.ts",
    name: "a trip's hotel",
    show: () => <TravellerAppPart part="HotelsFlightsPart" />,
  },
  {
    change: movePoint,
    file: "travellerApp/parts/photo/usePhotoDesk.ts",
    name: "the point moved on a trip's photo",
    show: () => <TravellerAppPart part="PhotoPart" />,
  },
  {
    change: choosePhoto,
    file: "travellerApp/parts/photo/usePhotoDesk.ts",
    name: "a trip's photo that did not arrive",
    show: () => <TravellerAppPart part="PhotoPart" />,
  },
  {
    change: () => type("Message"),
    file: "travellerApp/parts/announcements/AnnouncementsPart.tsx",
    show: () => <TravellerAppPart part="AnnouncementsPart" />,
  },
  {
    change: async () => {
      await until(checklistItem);
      await act(async () => checklistItem().click());
      await type("Name");
    },
    file: "travellerApp/parts/checklist/ChecklistPart.tsx",
    show: () => <TravellerAppPart part="ChecklistPart" />,
  },
  {
    change: () => type("Note for this trip"),
    file: "travellerApp/parts/destination/useTripNote.ts",
    show: () => <TravellerAppPart part="DestinationPart" />,
  },
  {
    change: makeLink,
    drop: "Leave without them",
    file: "jobCard/useInviteLinks.ts",
    keep: "Stay here",
    name: "invite links on screen",
    show: () => <TravellerAppPart part="InvitesPart" />,
  },
  {
    change: () => type("Reason"),
    file: "record/SidePanelForm.tsx",
    panel: true,
    show: () => <ShortForm />,
  },
  {
    change: () => type("Reason"),
    file: "travellerApp/parts/day-plan/PlanDialog.tsx",
    panel: true,
    show: () => <PlanForm />,
  },
  {
    change: () => type("Name of the place"),
    file: "travellerApp/parts/day-plan/PlanDialog.tsx",
    name: "a new destination page",
    panel: true,
    show: () => (
      <parts.AddDestinationDialog guides={NONE} onAdded={nothing} onClose={closed} open />
    ),
  },
  {
    change: async () => {
      await type("Introduction");
      await until(() => document.body.textContent.includes("Your last changes are not saved"));
    },
    file: "destinations/useGuideEditor.ts",
    show: () => (
      <parts.AppRouterContext value={ROUTER}>
        <parts.DestinationEditor guide={GUIDE} remove={REMOVE} />
      </parts.AppRouterContext>
    ),
  },
];

/** What `change` typed, chose or moved is still in the form. */
const holdsWork = () =>
  [...document.querySelectorAll("input, textarea")].some((field) => field.value === "Typed") ||
  ["guests.xlsx", "lake.jpg", "Save the point", "#token=", "Sending passports"].some((words) =>
    document.body.textContent.includes(words)
  );

const question = () => document.querySelector('[role="alertdialog"]');
const address = () => window.location.pathname + window.location.search;

/** Every way to leave the page, each returning the move it would have made. */
function waysToLeave() {
  const moves = [];
  const link = document.createElement("a");
  link.href = "/portal/dashboard";
  link.textContent = "Dashboard";
  link.addEventListener("click", (event) => {
    event.preventDefault();
    moves.push("link");
  });
  document.body.append(link);
  const router = () => moves.push(`popstate ${address()}`);
  window.addEventListener("popstate", router);
  cleanups.push(() => window.removeEventListener("popstate", router));
  return {
    moves,
    ways: [
      ["a menu link", () => link.click()],
      ["Back", () => window.history.back()],
      [
        "the command window",
        () =>
          parts.leavePageFor
            ? parts.leavePageFor("/portal/leave", () => moves.push("command"))
            : moves.push("command"),
      ],
    ],
  };
}

function reload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function show({ address: search = "", show: render }) {
  window.history.pushState(null, "", "/portal/dashboard");
  window.history.pushState(null, "", `/portal/queries${search}`);
  const container = document.createElement("div");
  document.body.append(container);
  const root = parts.createRoot(container);
  await act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>{render()}</parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
  cleanups.push(() => act(async () => root.unmount()));
  await settle(300);
}

function guardedFiles(folder = PORTAL_DIR) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      return guardedFiles(file);
    }
    return SOURCE_FILE.test(entry.name) &&
      !entry.name.includes(".test.") &&
      !entry.name.startsWith("PortalUnsavedChanges") &&
      readFileSync(file, "utf8").includes("useUnsavedChangesGuard(")
      ? [path.relative(PORTAL_DIR, file)]
      : [];
  });
}

test("Every form and drawer that asks before closing is in the list below", () => {
  expect(new Set(guardedFiles())).toEqual(new Set(GUARDED.map(({ file }) => file)));
});

/** Every button that reads "Back" inside a form or panel, and the line that makes it ask first. */
const BACK_BUTTONS = {
  "operations/ThingPanel.tsx": ["operations/OperationsProvider.tsx", "back: () => leave(backOne)"],
  "workspace/officeCheckIn/DeleteSessionForm.tsx": [
    "workspace/officeCheckIn/TeamRecordDialogs.tsx",
    "leaveForm(() => setMode(DETAILS))",
  ],
  "workspace/officeCheckIn/TeamRecordDialogs.tsx": [
    "workspace/officeCheckIn/TeamRecordDialogs.tsx",
    "leaveForm(() => setMode(DETAILS))",
  ],
  // It goes from one decision to the other in the same form, which keeps everything typed.
  "workspace/operations/PassportCheckForm.tsx": [
    "workspace/operations/PassportCheckForm.tsx",
    'choose("verified")',
  ],
};
const BACK_BUTTON =
  /(?:<Button|<button)\b(?:(?!<\/[Bb]utton>)[\s\S])*?(?:>\s*Back\s*<\/|aria-label="Back")/;
const portalFiles = (folder = PORTAL_DIR) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && SOURCE_FILE.test(entry.name) && !entry.name.includes(".test.")
    )
    .map((entry) => path.join(entry.parentPath, entry.name));

test("Every form's own Back button asks as Escape does, or keeps what was typed", () => {
  const found = portalFiles()
    .filter((file) => BACK_BUTTON.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(PORTAL_DIR, file));
  // A new name here is a form with a way out of its own. Send it through `leaveForm` of its guard.
  expect(new Set(found)).toEqual(new Set(Object.keys(BACK_BUTTONS)));
  const unasked = Object.entries(BACK_BUTTONS)
    .filter(([, [file, line]]) => !readFileSync(path.join(PORTAL_DIR, file), "utf8").includes(line))
    .map(([file]) => file);
  expect(unasked).toEqual([]);
});

// Before the tests that agree to leave: such a yes lets every move pass for two seconds.
test.each([
  ["Save view", () => <parts.SaveViewDialog onClose={closed} onSave={nothing} open saving />],
  [
    "an office form",
    () => (
      <parts.OfficeDialog busy onClose={closed} open>
        <OfficeReason onChange={nothing} reason="Typed" />
      </parts.OfficeDialog>
    ),
  ],
])(
  "While %s is saving nothing leaves or closes it, so its save cannot close the next one",
  async (_name, render) => {
    await show({ show: render });
    const { moves, ways } = waysToLeave();
    closes = 0;
    for (const [, leave] of ways) {
      // biome-ignore lint/performance/noAwaitInLoops: one page, one way at a time.
      await act(async () => leave());
      await settle();
    }
    for (const button of document.querySelectorAll('[role="dialog"] button')) {
      if (["Cancel", "Close"].includes(button.textContent.trim())) {
        // biome-ignore lint/performance/noAwaitInLoops: one button at a time.
        await act(async () => button.click());
      }
    }
    expect(question()).toBeNull();
    expect(moves).toEqual([]);
    expect(closes).toBe(0);
  }
);

/** Its page takes the form away as soon as it is told to, as the real pages do. */
function AddedToAPage() {
  const [open, setOpen] = useState(true);
  return (
    <parts.AddDestinationDialog
      guides={NONE}
      onAdded={nothing}
      onClose={() => setOpen(false)}
      open={open}
    />
  );
}

const ticked = () => document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length;
const tickTwo = async () => {
  await press("Choose the sacred places");
  await until(() => document.querySelector('[role="checkbox"]'));
  for (const box of [...document.querySelectorAll('[role="checkbox"]')].slice(0, 2)) {
    // biome-ignore lint/performance/noAwaitInLoops: one tick at a time.
    await act(async () => box.click());
  }
};

test.each([
  [
    "The name of a new destination page",
    () => <AddedToAPage />,
    () => type("Name of the place"),
    () => textField("Name of the place")?.value === "Typed",
  ],
  [
    "Two ticked sacred places",
    () => <parts.SacredPlaces jobCardId="job-1" />,
    tickTwo,
    () => ticked() === 2,
  ],
])("%s stays after Escape, Back and Keep editing, and goes on Discard", async (...row) => {
  const [, render, change, isThere] = row;
  await show({ show: render });
  await change();
  expect(isThere()).toBe(true);
  const ways = [
    () =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
      ),
    () => window.history.back(),
  ];
  for (const leave of ways) {
    // biome-ignore lint/performance/noAwaitInLoops: one question at a time.
    await act(async () => leave());
    await until(() => question() || !isThere());
    expect(question()).not.toBeNull();
    await reply("Keep editing");
    await until(() => !question());
    await settle(300);
    expect(isThere()).toBe(true);
  }
  await act(async () => ways[0]());
  await reply("Discard changes");
  await until(() => !isThere());
  expect(isThere()).toBe(false);
});

test.each(GUARDED.map((entry) => [entry.name ?? entry.file, entry]))(
  "%s asks before a link, Back, the command window or a reload loses typed text, and drops it on Discard",
  async (_file, entry) => {
    const { drop = "Discard changes", keep = "Keep editing" } = entry;
    await show(entry);
    const here = address();
    expect(reload()).toBe(false);
    await entry.change();
    const { moves, ways } = waysToLeave();
    const faults = [];
    expect(reload()).toBe(true);
    for (const [way, leave] of ways) {
      // biome-ignore lint/performance/noAwaitInLoops: one page, one question at a time.
      await act(async () => leave());
      await until(() => question() || moves.length > 0);
      if (!question() || moves.length > 0 || address() !== here) {
        faults.push(`${way}: ${question() ? "asked, but moved" : "left without asking"}`);
        break;
      }
      await reply(keep);
      await until(() => !question());
    }
    expect(faults).toEqual([]);
    expect(moves).toEqual([]);

    await act(async () => ways[1][1]());
    await until(question);
    expect(holdsWork()).toBe(true);
    closes = 0;
    await reply(drop);
    await until(() => moves.length > 0 || (entry.panel && closes > 0));
    // The page may be kept and shown again, so the form lets go of the text itself, or is closed.
    expect(!holdsWork() || closes > 0).toBe(true);
    expect(moves).toEqual(entry.panel ? [] : ["popstate /portal/dashboard"]);
    expect(address()).toBe(entry.panel ? here : "/portal/dashboard");
  },
  60_000
);

test.each(GUARDED.filter(({ panel }) => panel).map((entry) => [entry.name ?? entry.file, entry]))(
  "A quick search command that opens another form asks for %s first, and runs only after Discard",
  async (_file, entry) => {
    await show(entry);
    await entry.change();
    const ran = [];
    await act(async () => parts.leavePanelFor(() => ran.push("first")));
    await until(question);
    await reply("Keep editing");
    await until(() => !question());
    expect(holdsWork()).toBe(true);
    closes = 0;
    await act(async () => parts.leavePanelFor(() => ran.push("second")));
    await until(question);
    await reply("Discard changes");
    await until(() => closes > 0);
    expect(closes).toBe(1);
    // The panel has gone once its owner takes it away, and only then the command runs.
    for (const cleanup of cleanups.splice(0)) {
      // biome-ignore lint/performance/noAwaitInLoops: the page is taken down in order.
      await cleanup();
    }
    await until(() => ran.length > 0);
    expect(ran).toEqual(["second"]);
  },
  60_000
);

test("Discarding for a link follows it once, and a form with nothing typed never asks", async () => {
  const [, , drawer] = GUARDED;
  await show(drawer);
  const { moves, ways } = waysToLeave();
  await act(async () => ways[0][1]());
  expect(question()).toBeNull();
  await drawer.change();
  await act(async () => ways[0][1]());
  await until(question);
  await reply("Discard changes");
  await until(() => moves.length > 1);
  expect(moves).toEqual(["link", "link"]);
  expect(reload()).toBe(false);
});

const LINKS = {
  cancelLabel: "Stay here",
  confirmLabel: "Leave without them",
  message: "They are shown only now.",
  title: "Leave without these links?",
};
function OwnQuestion() {
  const { requestClose } = parts.useUnsavedChangesGuard({
    close: closed,
    question: LINKS,
    unsaved: true,
  });
  return (
    <button onClick={requestClose} type="button">
      Close them
    </button>
  );
}
const OWN_WORDS = [LINKS.title, LINKS.message, LINKS.cancelLabel, LINKS.confirmLabel].join("");

test("Closing asks a form's own question, with nothing added to it", async () => {
  await show({ show: () => <OwnQuestion /> });
  closes = 0;
  await press("Close them");
  await until(question);
  expect(question().textContent).toBe(OWN_WORDS);
  await reply(LINKS.cancelLabel);
  await until(() => !question());
  expect(closes).toBe(0);
  await press("Close them");
  await reply(LINKS.confirmLabel);
  expect(closes).toBe(1);
});

test("Leaving the page asks a form's own question, with nothing added to it", async () => {
  await show({ show: () => <OwnQuestion /> });
  const { moves, ways } = waysToLeave();
  await act(async () => ways[0][1]());
  await until(question);
  expect(question().textContent).toBe(OWN_WORDS);
  expect(moves).toEqual([]);
  await reply(LINKS.confirmLabel);
  await until(() => moves.length > 0);
  expect(moves).toEqual(["link"]);
});

const SEVERAL = "people";
const PEOPLE_LINES = [
  { person: { fullName: "Asha Rao", id: "traveller-1" }, trip: { jobCardId: "job-1" } },
];
function ChangeSeveral() {
  return (
    <parts.OperationsContext value={{ finish: nothing, reader: {}, trips: NONE }}>
      <parts.SeveralPanel id={SEVERAL} />
    </parts.OperationsContext>
  );
}
function SheetInOperations() {
  return (
    <parts.SheetInPanelContext value={true}>
      <parts.PassengerImportModal
        close={closed}
        commitPassengerImport={nothing}
        jobCards={NONE}
        open
        previewPassengerImport={nothing}
      />
    </parts.SheetInPanelContext>
  );
}
/** What the form for a tour manager lists. Only here: the other pages read these lists too. */
const TO_ASSIGN = {
  "crm/ops:listTourManagers": [{ id: "assignment-1", jobCode: "JC/1", name: "Rohan Das" }],
  "crm/postTourFeedback:listJobs": [
    { destination: "Kashmir", jobCardId: "job-1", jobCode: "JC/1" },
  ],
};
const FEEDBACK_ACCESS = "crm/travelerFeedback:getRequestAccess";
const PROFILE = { active: true, canManage: true, id: "profile-1", name: "Rohan Das" };

async function choose(label, value) {
  const entryLabel = [...document.querySelectorAll("label")].find((entry) =>
    entry.textContent.startsWith(label)
  );
  const field = entryLabel.control ?? entryLabel.querySelector("select");
  await act(() => {
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

/** The panel around these asks, so each has to tell it. */
test.each([
  [
    "A change for several people in Operations",
    () => <ChangeSeveral />,
    async () => {
      const field = document.querySelector('[data-field-key="value"]');
      await act(async () =>
        field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
      );
      await until(() => document.querySelectorAll('[role="option"]').length > 1);
      await act(async () => document.querySelectorAll('[role="option"]')[1].click());
    },
  ],
  ["A sheet that an Operations panel has read", () => <SheetInOperations />, () => chooseFile()],
  [
    "A name for a feedback link",
    () => <parts.TravelerFeedbackPanel job={TOUR} jobCardId="job-1" />,
    () => type("Trip name travellers will see"),
  ],
  [
    "A Job Card chosen for a tour manager",
    () => <parts.AssignmentHistory profile={PROFILE} />,
    () => choose("Assign to a Job Card", "job-1"),
  ],
  [
    "An assignment chosen for a tour manager",
    () => <parts.AssignmentHistory profile={PROFILE} />,
    () => choose("Unlinked assignment", "assignment-1"),
  ],
])("%s is told to the panel it is in", async (...row) => {
  const [, render, change] = row;
  Object.assign(PAGES, TO_ASSIGN);
  ANSWERS[FEEDBACK_ACCESS] = { canManage: true };
  cleanups.push(() => {
    delete ANSWERS[FEEDBACK_ACCESS];
    for (const name of Object.keys(TO_ASSIGN)) {
      delete PAGES[name];
    }
  });
  const told = new Map();
  const report = (source, unsaved) => told.set(source, unsaved);
  const isUnsaved = () => [...told.values()].includes(true);
  parts.noteTableLines(SEVERAL, { isWhole: true, lines: PEOPLE_LINES });
  parts.changePeopleView(SEVERAL, { chosen: new Set(["traveller-1"]) });
  await show({
    show: () => (
      <parts.UnsavedChangesProvider report={report}>{render()}</parts.UnsavedChangesProvider>
    ),
  });
  expect(isUnsaved()).toBe(false);
  await change();
  await until(isUnsaved);
  expect(isUnsaved()).toBe(true);
});
