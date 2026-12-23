// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { RefObject } from "react";
import { PartNotice } from "../travellerApp/PartNotice";
import { PhotoEditor } from "../travellerApp/parts/photo/PhotoEditor";
import { PhotoOnItsWay, UploadProblem } from "../travellerApp/parts/photo/PhotoUpload";
import { PointBar } from "../travellerApp/parts/photo/PointBar";
import { PHOTO_RULES, PHOTO_TYPES } from "../travellerApp/parts/photo/photoFile";
import { SMALL_BUTTON, saveOf } from "../travellerApp/parts/photo/photoWords";
import { type PhotoDesk, TRIP } from "../travellerApp/parts/photo/usePhotoDesk";
import type { Guide } from "./destinationWords";
import { GuidePhoto } from "./GuidePhoto";

type Photo = Guide["photo"];

/** Another person's change to the photo, or a file that did not arrive. */
function PhotoTrouble({ desk, onChoose }: { desk: PhotoDesk; onChoose: () => void }) {
  const { lost, points, upload } = desk;
  const [changed] = lost;
  return (
    <>
      {changed ? (
        <PartNotice
          actions={
            <button className={SMALL_BUTTON} onClick={() => points.drop(TRIP)} type="button">
              Close
            </button>
          }
          title={`Someone else ${changed.how === "removed" ? "removed this photo" : "chose another photo"}`}
          urgent
        >
          The point you moved was on the one before, so it was not saved.
        </PartNotice>
      ) : null}
      {points.standingOf(TRIP) === "clash" ? (
        <PartNotice
          actions={
            <>
              <button className={SMALL_BUTTON} onClick={() => points.keepMine(TRIP)} type="button">
                Keep mine
              </button>
              <button className={SMALL_BUTTON} onClick={() => points.drop(TRIP)} type="button">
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
          onChoose={onChoose}
          onDrop={desk.stop}
          onTryAgain={desk.tryAgain}
          upload={upload}
        />
      ) : null}
    </>
  );
}

/** The photo at a size to move its point on. */
function PhotoPoint({
  desk,
  name,
  photo,
  pointRef,
}: {
  desk: PhotoDesk;
  name: string;
  photo: Photo;
  pointRef: RefObject<HTMLDivElement | null>;
}) {
  const { points } = desk;
  const focus = points.focusOf(TRIP);
  if (!(photo && focus)) {
    return null;
  }
  const toPoint = () => pointRef.current?.focus({ preventScroll: true });
  return (
    <div>
      <p className="mb-3 max-w-prose text-pretty text-brand-muted text-sm">
        The bright part is what shows at the top of the trip page. Drag the point to what must stay
        in view
        <span className="pointer-coarse:hidden">, or use the arrow keys</span>.
      </p>
      <PhotoEditor
        focus={focus}
        name={name}
        onMove={(to) => points.move(TRIP, to)}
        photo={photo}
        pointRef={pointRef}
      />
      {desk.isMoved(TRIP) ? (
        <PointBar
          onSave={async () => {
            await points.save(TRIP);
            toPoint();
          }}
          onUndo={() => {
            points.drop(TRIP);
            toPoint();
          }}
          save={saveOf(desk, TRIP)}
        />
      ) : null}
    </div>
  );
}

/** On a narrow page moving the point is in the menu of the head, as there is room for one button. */
function PhotoButtons({
  moving,
  onChoose,
  onMoving,
  there,
}: {
  moving: boolean;
  onChoose: () => void;
  onMoving: (moving: boolean) => void;
  there: boolean;
}) {
  if (moving) {
    return (
      <button
        className="portal-quiet-btn -mr-2.5 text-sm!"
        onClick={() => onMoving(false)}
        type="button"
      >
        Close
      </button>
    );
  }
  return (
    <div className="flex shrink-0 gap-5">
      {there ? (
        <span className="@max-[40rem]/fields:hidden">
          <button
            className="portal-quiet-btn mr-0! text-sm!"
            onClick={() => onMoving(true)}
            type="button"
          >
            Move the point
          </button>
        </span>
      ) : null}
      <button
        aria-label={there ? "Change the photo" : undefined}
        className="portal-quiet-btn -mr-2.5 text-sm!"
        onClick={onChoose}
        type="button"
      >
        {there ? "Change" : "Choose a photo"}
      </button>
    </div>
  );
}

/** The page's photo in one row, and under it what is being done with it. */
export function GuidePhotoField({
  desk,
  fileRef,
  moving,
  name,
  onChoose,
  onMoving,
  photo,
  pointRef,
  rowRef,
}: {
  desk: PhotoDesk;
  fileRef: RefObject<HTMLInputElement | null>;
  moving: boolean;
  /** The page's name, which stands in for a trip's on the phone. */
  name: string;
  onChoose: () => void;
  onMoving: (moving: boolean) => void;
  photo: Photo;
  pointRef: RefObject<HTMLDivElement | null>;
  rowRef: RefObject<HTMLDivElement | null>;
}) {
  const { sending, stop, upload } = desk;
  return (
    <div className="mb-5 grid gap-4">
      <div className="flex items-center gap-4 outline-none" ref={rowRef} tabIndex={-1}>
        <GuidePhoto photo={photo} size="medium" />
        <div className="min-w-0 flex-1">
          <h3 className="font-medium text-brand-dark text-sm">Photo</h3>
          <p className="text-pretty text-[length:var(--portal-meta-size)] text-brand-muted">
            Used when a trip has no photo of its own
          </p>
        </div>
        {sending ? null : (
          <PhotoButtons
            moving={moving}
            onChoose={onChoose}
            onMoving={onMoving}
            there={photo !== null}
          />
        )}
      </div>
      <input
        accept={PHOTO_TYPES}
        aria-label="Photo file"
        className="hidden"
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          if (file) {
            desk.choose(TRIP, file);
          }
          target.value = "";
        }}
        ref={fileRef}
        type="file"
      />
      <PhotoTrouble desk={desk} onChoose={onChoose} />
      {sending && upload ? <PhotoOnItsWay onStop={stop} upload={upload} /> : null}
      {moving && !sending ? (
        <PhotoPoint desk={desk} name={name} photo={photo} pointRef={pointRef} />
      ) : null}
      {photo && !moving ? null : (
        <p className="max-w-prose text-pretty text-[length:var(--portal-meta-size)] text-brand-muted">
          {PHOTO_RULES} Show a place, never a traveller: anyone with the photo's address can open
          it.
        </p>
      )}
    </div>
  );
}
