"use client";

import { FileText, ImageOff } from "lucide-react";
import { useRef } from "react";
import { type Departure, personName, tripThing } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { isToCompare, passportWord } from "../people/peopleWords";
import type { Person } from "../useTrip";
import { useShownPart } from "./panelParts";
import { type PictureOf, useSmallPicture } from "./useSmallPicture";

export interface Doubt {
  givenNames: string;
  id: string;
  mimeType: string;
  reason: { code: string; words: string };
  surname: string;
}

/** The few words under a picture. The panel it opens says the whole sentence. */
const SHORT_REASONS = new Map([
  ["adult_child_differs", "Child or adult?"],
  ["check_digits_wrong", "Check number"],
  ["birth_date_differs", "Same name twice"],
  ["gender_differs", "Same name twice"],
  ["number_differs", "Same name twice"],
  ["same_name_two_passports", "Same name twice"],
  ["several_same_name", "Same name twice"],
  ["similar_name", "Similar name"],
  ["no_passport_found", "Not a passport?"],
  ["several_passports", "Several passports"],
  ["which_group", "Which group?"],
]);

const hasNoPicture = (person: Person) =>
  person.passportCheckStatus === "none" || person.passportPictureMissing;

function WallPicture({
  isDoubt = false,
  name,
  of,
  onOpen,
  word,
}: {
  isDoubt?: boolean;
  name: string;
  of: PictureOf | null;
  onOpen: () => void;
  word: string;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const url = useSmallPicture(boxRef, of);
  const Empty = of ? FileText : ImageOff;
  return (
    <li>
      <button
        className="ops-picture"
        data-doubt={isDoubt || undefined}
        onClick={onOpen}
        type="button"
      >
        <span className="ops-picture-box" ref={boxRef}>
          {url ? (
            // biome-ignore lint/performance/noImgElement: The picture is private and in this tab's memory; no image service may see it.
            <img alt="" height={96} src={url} width={136} />
          ) : (
            <Empty aria-hidden="true" size={20} />
          )}
        </span>
        <b>{name}</b>
        <span className="ops-small">{word}</span>
      </button>
    </li>
  );
}

/** Every passport of a trip as a small picture, the ones that need somebody first. */
export function PassportWall({
  doubts,
  people,
  trip,
}: {
  doubts: readonly Doubt[];
  people: readonly Person[];
  trip: Departure;
}) {
  const { open } = useOperations();
  const missingLast = [...people].sort(
    (left, right) =>
      Number(hasNoPicture(left)) - Number(hasNoPicture(right)) ||
      left.fullName.localeCompare(right.fullName)
  );
  const { more, part } = useShownPart(missingLast);
  if (doubts.length === 0 && people.length === 0) {
    return null;
  }
  return (
    <>
      <ul aria-label="Passports of this trip" className="ops-wall">
        {doubts.map((doubt) => (
          <WallPicture
            isDoubt
            key={doubt.id}
            name={
              personName([doubt.givenNames, doubt.surname].filter(Boolean).join(" ")) ||
              "No name was read"
            }
            of={{ fileId: doubt.id, kind: "file" }}
            onOpen={() => open(tripThing("doubt", trip, doubt.id))}
            word={SHORT_REASONS.get(doubt.reason.code) ?? "Needs you"}
          />
        ))}
        {part.map((person) => (
          <WallPicture
            key={person.id}
            name={personName(person.fullName)}
            of={hasNoPicture(person) ? null : { kind: "traveller", travellerId: person.id }}
            onOpen={() =>
              open(tripThing(isToCompare(person) ? "compare" : "person", trip, person.id))
            }
            word={passportWord(person)}
          />
        ))}
      </ul>
      {more}
    </>
  );
}
