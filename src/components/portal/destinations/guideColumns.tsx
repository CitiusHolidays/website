import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import {
  type GuideRow,
  placeNames,
  sectionsLabel,
  tripsFigure,
  tripsLabel,
} from "./destinationWords";
import { GuidePhoto } from "./GuidePhoto";
import { PageState } from "./PageState";

export const guideLabel = ({ draft }: GuideRow) => draft.title;

const stateLabel = ({ publishedAt }: GuideRow) => (publishedAt === null ? "Draft" : "Published");

export const GUIDE_COLUMNS: PortalGridColumn<GuideRow>[] = [
  {
    cellClassName: "font-medium",
    id: "destination",
    kind: "identity",
    label: "Destination",
    render: (guide) => (
      <span className="flex min-w-52 items-center gap-3.5 py-0.5">
        <GuidePhoto photo={guide.photo} size="small" />
        <span className="wrap-anywhere line-clamp-2">{guide.draft.title}</span>
      </span>
    ),
    sortValue: guideLabel,
  },
  {
    hideable: true,
    id: "places",
    label: "Suggested for trips to",
    render: ({ draft }) =>
      draft.matches.length > 0 ? (
        <span className="line-clamp-2 min-w-40 text-brand-muted">{placeNames(draft.matches)}</span>
      ) : null,
    sortValue: ({ draft }) => placeNames(draft.matches),
  },
  {
    align: "right",
    id: "sections",
    label: "Sections",
    render: sectionsLabel,
    sortValue: ({ draft }) => draft.sections.length,
  },
  {
    align: "right",
    id: "trips",
    label: "Trips",
    render: tripsFigure,
    sortValue: ({ tripCount }) => tripCount,
  },
  {
    id: "state",
    kind: "status",
    label: "State",
    render: (guide) => <PageState guide={guide} />,
    sortValue: stateLabel,
  },
  {
    hideable: true,
    id: "edited",
    label: "Edited",
    render: ({ updatedAt }) => formatDisplayDate(updatedAt),
    sortValue: ({ updatedAt }) => updatedAt,
  },
];

/** On a phone: the photo, the name and what it holds, with the state at the end. */
export function guideCard(guide: GuideRow) {
  return (
    <div className="flex items-center gap-3">
      <GuidePhoto photo={guide.photo} size="small" />
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere font-medium text-brand-dark text-sm">{guide.draft.title}</p>
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {sectionsLabel(guide)} sections · {tripsLabel(guide)}
        </p>
      </div>
      <PageState guide={guide} />
    </div>
  );
}
