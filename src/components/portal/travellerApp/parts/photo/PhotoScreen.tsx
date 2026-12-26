import { PhoneCard, PhoneCover, PhoneFrame, PhonePiece, PhoneText } from "../../phone/PhoneFrame";
import {
  type Focus,
  headerFrame,
  imagePosition,
  LIST_CARD,
  partOfPhoto,
  type Size,
} from "./photoCrop";

/** A trip's picture as the app gets it. Without a size and a point, its centre shows. */
export interface CoverPhoto extends Partial<Size> {
  focus?: Focus;
  path: string;
}

const HEADING = "mb-2 font-semibold text-brand-dark text-sm";

function positionIn({ focus, height, width }: CoverPhoto, frame: Size) {
  return focus && height && width
    ? imagePosition(partOfPhoto({ height, width }, focus, frame))
    : undefined;
}

/** The trip in the traveller's list of trips: the photo in a wide window, its name and dates under it. */
function ListCard({ line, photo, place }: { line: string; photo: CoverPhoto; place: string }) {
  const { x, y } = positionIn(photo, LIST_CARD) ?? { x: 0.5, y: 0.5 };
  return (
    <PhonePiece>
      <PhoneCard>
        {/* biome-ignore lint/performance/noImgElement: the same file as the photo beside it. */}
        <img
          alt=""
          className="-mx-4 -mt-4 mb-3.5 block max-w-none rounded-t-[24px] object-cover"
          height={LIST_CARD.height}
          src={photo.path}
          style={{
            height: LIST_CARD.height,
            objectPosition: `${x * 100}% ${y * 100}%`,
            width: LIST_CARD.width,
          }}
          width={LIST_CARD.width}
        />
        <PhoneText size="strong">{place}</PhoneText>
        <PhoneText muted>{line}</PhoneText>
      </PhoneCard>
    </PhonePiece>
  );
}

/** The trip's cover in the app, and with room for it the same photo in the list of trips. */
export function PhotoScreen({
  caption,
  client,
  dates,
  listLine,
  photo,
  place,
  tag,
  withList,
}: {
  caption?: string;
  client: string;
  dates: string;
  listLine: string;
  /** Null when the app draws a plain cover of its own. */
  photo: CoverPhoto | null;
  place: string;
  /** For example "In 23 days". */
  tag?: string;
  withList: boolean;
}) {
  const both = withList && photo !== null;
  const frame = headerFrame(photo ?? {});
  return (
    <>
      {both ? <p className={HEADING}>Trip page</p> : null}
      <div className={both ? "@[64rem]/part:[zoom:0.72]" : ""}>
        <PhoneFrame bare caption={caption}>
          <PhoneCover
            focus={photo ? positionIn(photo, frame) : undefined}
            frame={frame}
            photo={photo?.path ?? null}
            tag={tag}
            title={place}
          >
            {client}
            <br />
            {dates}
          </PhoneCover>
        </PhoneFrame>
      </div>
      {both ? (
        <div className="mt-5">
          <p className={HEADING}>In the trip list</p>
          <ListCard line={listLine} photo={photo} place={place} />
        </div>
      ) : null}
    </>
  );
}
