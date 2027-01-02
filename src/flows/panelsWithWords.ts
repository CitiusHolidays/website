import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The files of the Staff Workspace in which somebody can hold something that is not saved yet, read from
 * the code. Each has its line in `staffForms.ts`, and here stands why some need none.
 */
const PORTAL = join(process.cwd(), "src/components/portal");
const CODE = /\.[jt]sx?$/;
const TEST = /\.test\./;
const COMMENT = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm;
/** A form, a side panel, or the call that says "this is not saved". */
const HOLDS_WORDS =
  /<(?:form|PortalForm|PanelForm|SidePanelForm|PlanDialog|PortalPanel|OfficeDialog|ImportModalShell)\b|\b(?:useReportUnsavedChanges|useUnsavedChangesGuard)\(/;
/** The panels of Operations open by their name in the address, so there a bare field counts as well. */
const IN_OPERATIONS = /^operations\/(?:panels|people)\//;
const HAS_FIELD =
  /<(?:input|textarea|select|Input|Textarea|Select|FullDateInput|Checkbox|Combobox)\b/;

const ON_A_PAGE = "a part of a page: PortalUnsavedChanges.mounted.test.jsx leaves it in every way";
const ONLY_ASKS = "asks yes or no: nothing is typed or chosen in it";
const DRAWS = "draws what the forms with a line are made of";
const AT_ONCE = "each press is saved, or shown, at once";

const WITHOUT_A_LINE = {
  "destinations/PageInUseDialog.tsx": ONLY_ASKS,
  "destinations/PublishGuideDialog.tsx": ONLY_ASKS,
  "destinations/useGuideEditor.ts": `saves by itself; ${ON_A_PAGE}`,
  "document-preview/DocumentPreviewHost.tsx": "its one field searches in the file on screen",
  "jobCard/useInviteLinks.ts": ON_A_PAGE,
  "operations/OperationsProvider.tsx": DRAWS,
  "operations/panels/BringInPanel.tsx": "walked as SheetReader.tsx",
  "operations/panels/DatesPanel.tsx": "walked as operations/panels/panelParts.tsx",
  "operations/panels/PassportsPanel.tsx": AT_ONCE,
  "operations/panels/RoomsPanel.tsx": AT_ONCE,
  "operations/panels/SheetsPanel.tsx": "its box says what a download leaves out",
  "operations/people/PeopleTable.tsx": "a table on a page, whose ticks stay",
  "operations/useTripDrops.ts": ON_A_PAGE,
  "PortalDateInput.js": DRAWS,
  "PortalForm.tsx": DRAWS,
  "PortalUnsavedChanges.tsx": DRAWS,
  "record/RecordDrawerFrame.tsx": DRAWS,
  "record/RecordSection.tsx": "walked as record/useRecordEdit.ts",
  "travellerApp/parts/announcements/AnnouncementsPart.tsx": ON_A_PAGE,
  "travellerApp/parts/announcements/SendDialog.tsx": ONLY_ASKS,
  "travellerApp/parts/checklist/ChecklistPart.tsx": ON_A_PAGE,
  "travellerApp/parts/checklist/ItemsForm.tsx": "walked as ChecklistPart.tsx",
  "travellerApp/parts/checklist/PublishQuestion.tsx": ONLY_ASKS,
  "travellerApp/parts/day-plan/PublishDialog.tsx": ONLY_ASKS,
  "travellerApp/parts/day-plan/usePlanDesk.ts": `saves by itself; ${ON_A_PAGE}`,
  "travellerApp/parts/destination/useTripNote.ts": "walked as TripNoteForm.tsx",
  "travellerApp/parts/invites/InviteDialog.tsx": ONLY_ASKS,
  "travellerApp/parts/photo/usePhotoDesk.ts": ON_A_PAGE,
  "workspace/EventPhotoBoothEditor.tsx": "a page of its own, and no panel",
  "workspace/modals/CommercialFileUploadEditor.tsx": "walked as CommercialFilesModal.tsx",
  "workspace/modals/FlightExportModal.tsx": "what a download holds, and nothing is stored",
  "workspace/modals/ImportReconciliationModal.tsx": ONLY_ASKS,
  "workspace/modals/PassengerExportModal.tsx": "what a download holds, and nothing is stored",
  "workspace/modals/spreadsheetModalShell.tsx": DRAWS,
  "workspace/officeCheckIn/MyDayPanel.tsx": "walked as DeleteSessionForm.tsx",
  "workspace/officeCheckIn/OfficeCheckInParts.tsx": DRAWS,
} satisfies Record<string, string>;

/** A line can say after the file what is open in it: "GroupPanel.tsx, a new group". */
const fileOf = (line: string) => line.split(", ")[0];

const holdsWords = (file: string) => {
  const source = readFileSync(join(PORTAL, file), "utf8").replace(COMMENT, "");
  return HOLDS_WORDS.test(source) || (IN_OPERATIONS.test(file) && HAS_FIELD.test(source));
};

/** The panels that nobody walks, and the lines and reasons whose file is gone. */
export function panelsWithoutALine(lines: readonly string[]) {
  const found = readdirSync(PORTAL, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && CODE.test(entry.name) && !TEST.test(entry.name))
    .map((entry) => relative(PORTAL, join(entry.parentPath, entry.name)))
    .filter(holdsWords);
  const holding = new Set(found);
  const named = new Set([...lines.map(fileOf), ...Object.keys(WITHOUT_A_LINE)]);
  return {
    // A list of its own for the forms of EntityModalShell.js has no files.
    gone: Object.keys(WITHOUT_A_LINE).filter((file) => !holding.has(file)),
    missing: found.filter((file) => !named.has(file)),
  };
}
