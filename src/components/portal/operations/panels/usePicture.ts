import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useEffectEvent, useState } from "react";
import { loadDrivePicture } from "../../workspace/operations/passportCheckScan";
import type { PassportCheckScan } from "../../workspace/operations/usePassportCheck";

type Picture = FunctionReturnType<typeof api.crm.tripPassportActions.getPicture>;

/**
 * A passport picture from Google Drive. Each reading is recorded, so it is read once when `asked` and
 * again only on `load`. The copy in this browser is freed when the panel goes on or closes.
 */
export function usePicture(ask: () => Promise<Picture>, asked: boolean) {
  const [round, setRound] = useState(0);
  const [scan, setScan] = useState<PassportCheckScan | null>(null);
  const read = useEffectEvent(() => loadDrivePicture(ask));
  const isWanted = asked || round > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: Each round reads the picture again.
  useEffect(() => {
    if (!isWanted) {
      return;
    }
    let isOpen = true;
    let objectUrl = "";
    read().then((answer) => {
      if (!isOpen) {
        return;
      }
      if (answer.status !== "ready") {
        setScan(answer);
        return;
      }
      const { bytes, mimeType } = answer.file;
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
      setScan({ ...answer, objectUrl });
    });
    return () => {
      isOpen = false;
      URL.revokeObjectURL(objectUrl);
    };
  }, [isWanted, round]);
  return {
    askNew: () => setScan({ status: "none" }),
    fail: (message: string) => setScan({ message, status: "failed" }),
    load: () => {
      setScan({ status: "loading" });
      setRound(round + 1);
    },
    scan: scan ?? ({ status: asked ? "loading" : "none" } satisfies PassportCheckScan),
  };
}
