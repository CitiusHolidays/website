// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
import { PartNotice } from "../../PartNotice";
import { SMALL_BUTTON } from "./photoWords";
import type { Upload } from "./usePhotoDesk";

const progressWords = (sent: number) =>
  sent < 1 ? `Uploading, ${Math.round(sent * 100)}%` : "Making it ready for phones…";

/** The chosen photo on its way, in the place it will have. */
export function PhotoOnItsWay({ onStop, upload }: { onStop: () => void; upload: Upload }) {
  const { picture, sent } = upload;
  const words = progressWords(sent);
  /** Said once per step: every percent would be too much to listen to. */
  const step = sent < 1 ? "Uploading the photo" : words;
  return (
    <div aria-busy="true" data-testid="photo-upload">
      <div className="grid min-h-48 place-items-center overflow-hidden rounded-lg bg-brand-dark/5">
        {picture ? (
          // biome-ignore lint/performance/noImgElement: a file of this computer, not on the web yet.
          <img
            alt="What you chose"
            className="max-h-[30rem] max-w-full opacity-60"
            height={480}
            src={picture}
            style={{ height: "auto", width: "auto" }}
            width={640}
          />
        ) : null}
      </div>
      <div className="mt-3 flex min-h-11 items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-brand-dark text-sm tabular-nums">{words}</p>
          <p className="sr-only" role="status">
            {step}
          </p>
          <div
            aria-label="Photo upload"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(sent * 100)}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-dark/10"
            role="progressbar"
          >
            <div
              className="h-full rounded-full bg-citius-blue transition-[width] duration-(--portal-t-state)"
              style={{ width: `${sent * 100}%` }}
            />
          </div>
        </div>
        {sent < 1 ? (
          <button className={SMALL_BUTTON} onClick={onStop} type="button">
            Stop
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Why a chosen photo is not there: refused before or by the server, or the connection went. */
export function UploadProblem({
  onChoose,
  onDrop,
  onTryAgain,
  upload,
}: {
  onChoose: () => void;
  onDrop: () => void;
  onTryAgain: () => void;
  upload: Upload;
}) {
  const { file, problem, sent, state } = upload;
  if (state === "cut") {
    return (
      <PartNotice
        actions={
          <>
            <button className={SMALL_BUTTON} onClick={onTryAgain} type="button">
              Try again
            </button>
            <button className={SMALL_BUTTON} onClick={onDrop} type="button">
              Leave it
            </button>
          </>
        }
        title="The upload was cut off"
        urgent
      >
        {sent < 1
          ? `Nothing was changed. ${file.name} is still chosen here: check your connection and try again.`
          : `${file.name} may have arrived. If it does not show here in a moment, try again.`}
      </PartNotice>
    );
  }
  return (
    <PartNotice
      actions={
        <>
          <button className={SMALL_BUTTON} onClick={onChoose} type="button">
            Choose another photo
          </button>
          <button className={SMALL_BUTTON} onClick={onDrop} type="button">
            Leave it
          </button>
        </>
      }
      title={`${file.name} was not used`}
      urgent
    >
      {problem}
    </PartNotice>
  );
}
