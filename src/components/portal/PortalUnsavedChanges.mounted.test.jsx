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
const MUTATIONS = {
  "crm/dayPlans:saveDraft": refuse,
  "crm/destinationGuides:saveDraft": refuse,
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
    import("./workspace/operations/PassportUploadModal"),
    import("./workspace/operations/PassportCheckDialog"),
    import("@/lib/portal/pageLeave").catch(() => ({})),
    import("next/dist/shared/lib/hooks-client-context.shared-runtime"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
    import("./destinations/AddDestinationDialog"),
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

function PassportForm() {
  const [form, setForm] = useState({
    dateOfBirth: "",
    expiryDate: "",
    nationality: "",
    number: "",
  });
  return (
    <parts.PassportUploadModal
      isUploading={false}
      onClose={closed}
      onSubmit={nothing}
      passportForm={form}
      setPassportForm={setForm}
      uploadError=""
      uploadTraveller={{ fullName: "Asha Rao", id: "traveller_1" }}
    />
  );
}

const PASSPORT_CHECK_RUN = {
  close: closed,
  next: null,
  opening: {
    decided: null,
    details: {
      canDecide: true,
      checkedAt: null,
      checkedByName: "",
      detailsUnreadable: false,
      duplicateTraveller: null,
      fields: {
        dateOfBirth: "1974-08-12",
        expiryDate: "2034-04-15",
        issueDate: "2024-04-16",
        nationality: "UTOPIAN",
        number: "L898902C3",
        placeOfBirth: "ZENITH",
        placeOfIssue: "NORTHPORT",
        sex: "F",
      },
      fullName: "Anna Maria Eriksson",
      givenNames: "Anna Maria",
      hasScan: false,
      reason: null,
      revision: 1,
      status: "pending",
      surname: "Eriksson",
      travellerId: "traveller_1",
      warnings: [],
    },
    error: "",
    id: 1,
    scan: { status: "none" },
    traveller: { fullName: "Anna Maria Eriksson", id: "traveller_1" },
  },
  waitingCount: 0,
};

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

/** Everything that asks before closing: where it does so, how to show it and how to change it. */
const GUARDED = [
  {
    change: () => type("Client / Company"),
    file: "entityModal/EntityModalShell.js",
    show: () => <StaffForm />,
  },
  {
    change: () => type(),
    file: "SaveViewDialog.js",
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
    show: () => (
      <parts.FlightImportModal close={closed} commitFlightImport={nothing} jobCards={NONE} open />
    ),
  },
  {
    change: () => type("Passport Number"),
    file: "workspace/operations/PassportUploadModal.tsx",
    show: () => <PassportForm />,
  },
  {
    change: () => type("Passport number"),
    file: "workspace/operations/PassportCheckDialog.tsx",
    show: () => <parts.PassportCheckDialog run={PASSPORT_CHECK_RUN} />,
  },
  {
    change: () => type(),
    file: "workspace/officeCheckIn/OfficeCheckInParts.tsx",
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
    change: async () => {
      await act(async () => document.querySelector('[aria-label="Take access away: Oma"]').click());
      await type("Reason");
    },
    file: "record/SidePanelForm.tsx",
    name: "a form in the side panel",
    show: () => <TravellerAppPart part="InvitesPart" />,
  },
  {
    change: () => type("Name of the place"),
    file: "destinations/AddDestinationDialog.tsx",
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
  ["guests.xlsx", "lake.jpg", "Save the point", "#token="].some((words) =>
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
      await press(keep, question());
      await until(() => !question());
    }
    expect(faults).toEqual([]);
    expect(moves).toEqual([]);

    await act(async () => ways[1][1]());
    await until(question);
    expect(holdsWork()).toBe(true);
    closes = 0;
    await press(drop, question());
    await until(() => moves.length > 0);
    // The page may be kept and shown again, so the form lets go of the text itself, or is closed.
    expect(!holdsWork() || closes > 0).toBe(true);
    expect(moves).toEqual(["popstate /portal/dashboard"]);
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
  await press("Discard changes", question());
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
  await press(LINKS.cancelLabel, question());
  await until(() => !question());
  expect(closes).toBe(0);
  await press("Close them");
  await press(LINKS.confirmLabel, question());
  expect(closes).toBe(1);
});

test("Leaving the page asks a form's own question, with nothing added to it", async () => {
  await show({ show: () => <OwnQuestion /> });
  const { moves, ways } = waysToLeave();
  await act(async () => ways[0][1]());
  await until(question);
  expect(question().textContent).toBe(OWN_WORDS);
  expect(moves).toEqual([]);
  await press(LINKS.confirmLabel, question());
  await until(() => moves.length > 0);
  expect(moves).toEqual(["link"]);
});
