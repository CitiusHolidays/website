// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
import { PartNotice } from "../../PartNotice";
import { UploadProblem } from "./PhotoUpload";
import { nameOf, SMALL_BUTTON } from "./photoWords";
import type { PhotoDesk, TripPhotos } from "./usePhotoDesk";

/** What needs a decision before work goes on: another person's change, a photo that did not arrive. */
export function PhotoNotices({
  desk,
  list,
  onChoose,
  shown,
}: {
  desk: PhotoDesk;
  list: TripPhotos;
  onChoose: (key: string) => void;
  shown: string;
}) {
  const { lost, points, upload } = desk;
  return (
    <div className="not-empty:mb-4 grid gap-3">
      {lost.map(({ how, key }) => (
        <PartNotice
          actions={
            <button className={SMALL_BUTTON} onClick={() => points.drop(key)} type="button">
              Close
            </button>
          }
          key={key}
          title={`Someone else ${how === "removed" ? "removed the photo" : "chose another photo"} of ${nameOf(list, key)}`}
          urgent
        >
          The point you moved was on the one before, so it was not saved.
        </PartNotice>
      ))}
      {points.standingOf(shown) === "clash" ? (
        <PartNotice
          actions={
            <>
              <button className={SMALL_BUTTON} onClick={() => points.keepMine(shown)} type="button">
                Keep mine
              </button>
              <button className={SMALL_BUTTON} onClick={() => points.drop(shown)} type="button">
                Use theirs
              </button>
            </>
          }
          title="Someone else moved this point"
          urgent
        >
          Yours is still here and is not saved.
        </PartNotice>
      ) : null}
      {upload?.state === "cut" || upload?.state === "refused" ? (
        <UploadProblem
          onChoose={() => onChoose(upload.key)}
          onDrop={desk.stop}
          onTryAgain={desk.tryAgain}
          upload={upload}
        />
      ) : null}
    </div>
  );
}
