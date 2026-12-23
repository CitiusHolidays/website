// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type RefObject, useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import type { RecordAction } from "@/components/portal/record/RecordDocument";
import { PartFrame } from "../../PartFrame";
import { PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { PhoneGroup } from "../contacts/PhoneGroup";
import { PhotoEditor } from "./PhotoEditor";
import { PhotoNotices } from "./PhotoNotices";
import { PhotoRows } from "./PhotoRows";
import { type CoverPhoto, PhotoScreen } from "./PhotoScreen";
import { PhotoOnItsWay } from "./PhotoUpload";
import { PointBar } from "./PointBar";
import type { Focus } from "./photoCrop";
import { PHOTO_RULES, PHOTO_TYPES } from "./photoFile";
import { removeWords, saveOf, WHOLE_TRIP } from "./photoWords";
import { type Cover, useCover } from "./useCover";
import { useOneRowHead } from "./useOneRowHead";
import {
  type Photo,
  type PhotoDesk,
  photoOf,
  TRIP,
  type TripPhotos,
  usePhotoDesk,
} from "./usePhotoDesk";

/** The point on screen: one for the trip's photo, one for each group's own. */
interface Shown {
  focus: Focus;
  key: string;
  photo: Photo;
}

/** The photo itself: on its way, or there with the point to move. */
function Picture({
  desk,
  onUndo,
  place,
  pointRef,
  shown,
}: {
  desk: PhotoDesk;
  /** Left out while the point is where it was saved, and where a bar at the bottom has it. */
  onUndo?: () => void;
  place: string;
  pointRef: RefObject<HTMLDivElement | null>;
  shown: Shown | null;
}) {
  const { points, sending, stop, upload } = desk;
  if (sending && upload) {
    return <PhotoOnItsWay onStop={stop} upload={upload} />;
  }
  if (!shown) {
    return null;
  }
  const { focus, key, photo } = shown;
  return (
    <>
      <PhotoEditor
        focus={focus}
        name={place}
        onMove={(to) => points.move(key, to)}
        photo={photo}
        pointRef={pointRef}
      />
      {onUndo ? (
        <button className="portal-quiet-btn -ml-2.5" onClick={onUndo} type="button">
          Put the point back
        </button>
      ) : null}
    </>
  );
}

function Help({ withPhoto }: { withPhoto: boolean }) {
  return withPhoto ? (
    <>
      The bright part is what shows at the top of the trip page. Drag the point to what must stay in
      view
      <span className="pointer-coarse:hidden">, or use the arrow keys</span>.
    </>
  ) : (
    "The first thing travellers see when they open their trip."
  );
}

/** The cover as travellers have it: this photo, or what the app shows without one. */
function OnPhone({ cover: { standIn, words }, shown }: { cover: Cover; shown: Shown | null }) {
  const { page } = usePartPlace();
  const photo: CoverPhoto | null = shown ? { ...shown.photo, focus: shown.focus } : standIn.photo;
  return (
    <PhotoScreen
      caption={photo ? undefined : "The app draws a plain cover until there is a photo."}
      {...words}
      photo={photo}
      withList={page}
    />
  );
}

/** Between the trip's photo and the groups' own, once a group has one. */
function WhosePhoto({
  list,
  onChange,
  value,
}: {
  list: TripPhotos;
  onChange: (key: string) => void;
  value: string;
}) {
  const own = list.batches.filter(({ photo }) => photo);
  return (
    <PhoneGroup
      groups={[
        { code: WHOLE_TRIP, id: TRIP },
        ...own.map(({ groupCode: code, travelBatchId: id }) => ({ code, id })),
      ]}
      onChange={onChange}
      value={value}
    />
  );
}

function LoadedPhoto({
  cover,
  desk,
  list,
  setKey,
  shown,
  shownKey,
}: {
  cover: Cover;
  desk: PhotoDesk;
  list: TripPhotos;
  setKey: (key: string) => void;
  shown: Shown | null;
  shownKey: string;
}) {
  const { standIn, words } = cover;
  const { full, page } = usePartPlace();
  const oneRowHead = useOneRowHead();
  const { confirm } = usePortalConfirm();
  const { isMoved, points, sending } = desk;
  const fileRef = useRef<HTMLInputElement>(null);
  const pointRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** Whose photo the file window is open for. */
  const choosingFor = useRef(TRIP);

  const choose = (key: string) => {
    choosingFor.current = key;
    fileRef.current?.click();
  };
  const save = async () => {
    await points.save(shownKey);
    pointRef.current?.focus({ preventScroll: true });
  };
  const askToRemove = async (key: string) => {
    const removed = await confirm({
      confirmLabel: "Remove",
      danger: true,
      onConfirm: () => desk.remove(key),
      ...removeWords(list, key, standIn.from),
    });
    if (removed) {
      listRef.current?.focus();
    }
  };
  const undo = () => {
    points.drop(shownKey);
    pointRef.current?.focus({ preventScroll: true });
  };
  const moved = isMoved(shownKey);
  const saveInHead = full && oneRowHead;
  const saveState = saveOf(desk, shownKey);
  let main: RecordAction | null = null;
  if (moved && saveInHead) {
    main = { id: "save", label: "Save the point", onSelect: save, pendingLabel: "Saving…" };
  } else if (!(list.trip || sending)) {
    main = { id: "choose", label: "Choose a photo", onSelect: () => choose(TRIP) };
  }
  return (
    <PartFrame
      help={<Help withPhoto={shown !== null} />}
      main={main}
      phone={<OnPhone cover={cover} shown={shown} />}
      save={saveInHead ? saveState : undefined}
      second={
        page || sending || !shown
          ? null
          : { id: "another", label: "Choose another photo", onSelect: () => choose(shownKey) }
      }
      tools={
        list.batches.some(({ photo }) => photo) ? (
          <WhosePhoto list={list} onChange={setKey} value={shownKey} />
        ) : undefined
      }
    >
      <input
        accept={PHOTO_TYPES}
        aria-label="Photo file"
        className="hidden"
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          if (file) {
            setKey(choosingFor.current);
            desk.choose(choosingFor.current, file);
          }
          target.value = "";
        }}
        ref={fileRef}
        type="file"
      />
      <PhotoNotices desk={desk} list={list} onChoose={choose} shown={shownKey} />
      <Picture
        desk={desk}
        onUndo={moved && saveInHead ? undo : undefined}
        place={words.place}
        pointRef={pointRef}
        shown={shown}
      />
      <p className="mt-1 max-w-prose text-pretty text-[length:var(--portal-meta-size)] text-brand-muted">
        {PHOTO_RULES} Show a place, never a traveller: anyone with the photo's address can open it.
      </p>
      <PhotoRows
        busy={sending}
        list={list}
        listRef={listRef}
        onChoose={choose}
        onRemove={askToRemove}
        page={page}
        standIn={standIn.from}
      />
      {moved && !saveInHead ? <PointBar onSave={save} onUndo={undo} save={saveState} /> : null}
    </PartFrame>
  );
}

/** The trip's photo and each group's own: which part of it a phone keeps, and changing it. */
export default function PhotoPart() {
  const { jobCardId } = usePartPlace();
  const desk = usePhotoDesk(jobCardId);
  const { list, points, upload } = desk;
  const [chosen, setKey] = useState(TRIP);
  // A group whose own photo is gone, or not there yet, shows the trip's.
  const has = photoOf(list, chosen) || upload?.key === chosen;
  const shownKey = has ? chosen : TRIP;
  const cover = useCover(jobCardId, shownKey);
  if (!(list && cover)) {
    return (
      <PartFrame>
        <PartWaiting />
      </PartFrame>
    );
  }
  const photo = photoOf(list, shownKey);
  const focus = points.focusOf(shownKey);
  return (
    <LoadedPhoto
      cover={cover}
      desk={desk}
      list={list}
      setKey={setKey}
      shown={photo && focus ? { focus, key: shownKey, photo } : null}
      shownKey={shownKey}
    />
  );
}
