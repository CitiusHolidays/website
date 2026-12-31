import { api } from "@convex/_generated/api";
import { useAction } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

export type PictureOf = FunctionArgs<typeof api.crm.tripPassportActions.getSmallPicture>["of"];

/** Pictures asked for at the same time. The rest of the wall waits its turn. */
const AT_ONCE = 4;
const NEAR = "200px";
let running = 0;
const queue: (() => void)[] = [];
const startNext = () => {
  if (running < AT_ONCE) {
    queue.shift()?.();
  }
};
function inQueue<Result>(isWanted: () => boolean, work: () => Promise<Result>) {
  return new Promise<Result | null>((resolve) => {
    queue.push(() => {
      if (!isWanted()) {
        resolve(null);
        startNext();
        return;
      }
      running += 1;
      work()
        .catch(() => null)
        .then((answer) => {
          running -= 1;
          resolve(answer);
          startNext();
        });
    });
    startNext();
  });
}

/**
 * A small passport picture, read when its place comes into view. Each reading is recorded, so none is
 * asked for before that. It lives in this tab's memory alone and is freed as soon as the wall goes.
 */
export function useSmallPicture(box: RefObject<HTMLElement | null>, of: PictureOf | null) {
  const getSmallPicture = useAction(api.crm.tripPassportActions.getSmallPicture);
  const [isNear, setIsNear] = useState(false);
  const [url, setUrl] = useState("");
  const read = useEffectEvent(() => (of ? getSmallPicture({ of }) : Promise.resolve(null)));
  const hasOne = of !== null;
  useEffect(() => {
    const place = box.current;
    if (!(place && hasOne)) {
      return;
    }
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          watcher.disconnect();
          setIsNear(true);
        }
      },
      { rootMargin: NEAR }
    );
    watcher.observe(place);
    return () => watcher.disconnect();
  }, [box, hasOne]);
  useEffect(() => {
    if (!isNear) {
      return;
    }
    let isOpen = true;
    let objectUrl = "";
    inQueue(() => isOpen, read).then((answer) => {
      if (!isOpen || answer?.status !== "picture") {
        return;
      }
      objectUrl = URL.createObjectURL(new Blob([answer.bytes], { type: answer.mimeType }));
      setUrl(objectUrl);
    });
    return () => {
      isOpen = false;
      URL.revokeObjectURL(objectUrl);
    };
  }, [isNear]);
  return url;
}
