import { VISA_NOTICE, type VisaWritten, visaSource } from "@convex/lib/visaGuidance";
import type { ReactNode } from "react";
import type { GuideRow } from "@/components/portal/destinations/destinationWords";
import { SECTION_ICONS, VISA_ICON } from "@/components/portal/destinations/sectionIcons";
import {
  PhoneCard,
  PhoneEntry,
  PhoneFrame,
  PhoneNote,
  PhonePicture,
  PhoneText,
} from "../../phone/PhoneFrame";

type Content = GuideRow["draft"];

/** Pairs as pairs: what to say or whom to call, and the word or number beside it. */
function Pairs({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <dl>
      {rows.map(({ label, value }) => (
        <div className="flex justify-between gap-3" key={`${label} ${value}`}>
          <dt>{label}</dt>
          <dd className="text-right font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ section }: { section: Content["sections"][number] }) {
  const { body, kind, places = [], rows = [], title } = section;
  const Icon = SECTION_ICONS[kind];
  return (
    <PhoneEntry before={<Icon className="mt-px shrink-0 text-citius-blue" size={22} />}>
      <PhoneText size="strong">{title}</PhoneText>
      {body ? <PhoneText muted>{body}</PhoneText> : null}
      {rows.length > 0 ? <Pairs rows={rows} /> : null}
      {places.map(({ mapQuery, name }) => (
        <PhoneText key={`${name} ${mapQuery}`} muted>
          {name}
        </PhoneText>
      ))}
    </PhoneEntry>
  );
}

const ARTICLE = /^(?:An?|The) /;

/** The visa part: what staff wrote, then always who wrote it, the day it was checked and who decides. */
function Visa({
  visa: { checkedOn, documents, forTravellersWith, howLong, whereToApply },
}: {
  visa: VisaWritten;
}) {
  const passport = forTravellersWith.replace(ARTICLE, (article) => article.toLowerCase());
  return (
    <PhoneEntry before={<VISA_ICON className="mt-px shrink-0 text-citius-blue" size={22} />}>
      <PhoneText size="strong">Visa</PhoneText>
      {passport ? <PhoneText muted>For travellers with {passport}</PhoneText> : null}
      {documents.length > 0 ? (
        <>
          <PhoneText>Documents:</PhoneText>
          <ul className="list-disc pl-5">
            {[...new Set(documents)].map((document) => (
              <li key={document}>{document}</li>
            ))}
          </ul>
        </>
      ) : null}
      {howLong ? <PhoneText>How long it takes: {howLong}</PhoneText> : null}
      {whereToApply ? (
        <PhoneText>
          Where to apply: <span className="whitespace-pre-line">{whereToApply}</span>
        </PhoneText>
      ) : null}
      <PhoneText muted size="small">
        {visaSource(checkedOn)} {VISA_NOTICE}
      </PhoneText>
    </PhoneEntry>
  );
}

/** The destination's page in the app, with this trip's own note between the words and the facts. */
export function DestinationScreen({
  caption,
  note,
  page,
  photo,
}: {
  caption?: ReactNode;
  note?: string;
  /** What is published. Null draws the screen without words: travellers do not have it. */
  page: (Pick<Content, "intro" | "sections" | "title"> & { visa?: VisaWritten }) | null;
  photo: string | null;
}) {
  return (
    <PhoneFrame caption={caption} title={page?.title ?? "Your destination"}>
      {page ? (
        <>
          {photo ? <PhonePicture src={photo} /> : null}
          {page.intro ? <PhoneText size="lead">{page.intro}</PhoneText> : null}
          {note ? <PhoneNote title="For this trip">{note}</PhoneNote> : null}
          {page.visa || page.sections.length > 0 ? (
            <PhoneCard rows>
              {page.visa ? <Visa visa={page.visa} /> : null}
              {page.sections.map((section) => (
                <Section key={section.kind} section={section} />
              ))}
            </PhoneCard>
          ) : null}
        </>
      ) : null}
    </PhoneFrame>
  );
}
