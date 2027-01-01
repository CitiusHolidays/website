"use client";

import { Loader2 } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useOffline } from "@/components/portal/travellerApp/useOffline";
import { Button } from "@/components/ui/application-button";
import { isChoosing } from "@/lib/portal/pageLeave";
import { mapMutationError } from "@/lib/portal/runMutation";
import type { Departure } from "@/lib/portal/tripNeeds";
import type { Answer } from "../../useAnswerInView";
import { type OnStep, StoppedHalfWay } from "../inTurn";
import { goOnWorking, leavesInsteadOfSaving, panelIsGone, thingShown } from "../operationsAddress";
import { problemAfterLeaving, problemWords } from "../problemWords";

export interface TripPanelProps {
  /** What stands after the trip in the address: a person, a file, a hotel. */
  id: string;
  trip: Departure;
}

export function PanelMessage({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  const isOffline = useOffline();
  if (busy && isOffline) {
    return (
      <div className="ops-calm">
        <p>This opens when the connection is back.</p>
      </div>
    );
  }
  return (
    <div className="ops-calm">
      <p className="flex items-center gap-2" role={busy ? "status" : undefined}>
        {busy ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : null}
        {children}
      </p>
    </div>
  );
}

export function PanelBody({
  children,
  title,
  why,
}: {
  children?: ReactNode;
  title: ReactNode;
  why?: ReactNode;
}) {
  return (
    <div className="ops-panel-body">
      <h3 className="ops-panel-say">{title}</h3>
      {why ? <p className="ops-why">{why}</p> : null}
      {children}
    </div>
  );
}

const FREE = { busy: false, problem: "", progress: "" };

/**
 * For words that stand in a panel: they come in the corner instead, when the person has left it by the
 * time there is something to say. `pressed` is called at the press, and answers with what says it.
 */
export function useSayIfGone(what: string) {
  const toast = usePortalToast();
  const isGoneRef = useRef(false);
  useEffect(() => {
    isGoneRef.current = false;
    return () => {
      isGoneRef.current = true;
    };
  }, []);
  return () => {
    const key = thingShown();
    return (words: string) => {
      if (words && (isGoneRef.current || panelIsGone(key))) {
        toast.error(`${what}: ${problemAfterLeaving(words)}`);
      }
    };
  };
}

/**
 * One save at a time, with what went wrong. `run` answers whether it was saved. A change for many
 * people passes on how far it is, and `progress` says so. A panel that was saved and waits for the
 * browser to take it away saves nothing more. `what` names the thing that is saved, for a refusal that
 * comes when the person has left the panel: it is then told in the corner.
 */
export function useSave(what: string) {
  const pressed = useSayIfGone(what);
  const [state, setState] = useState(FREE);
  const busyRef = useRef(false);
  const run = async <Result,>(
    work: (onStep: OnStep) => Promise<Result>,
    fallback = "It was not saved. Try again."
  ) => {
    if (busyRef.current || leavesInsteadOfSaving()) {
      return false;
    }
    busyRef.current = true;
    const sayIfGone = pressed();
    setState({ ...FREE, busy: true });
    const onStep: OnStep = (done, total) => {
      if (total > 1) {
        setState({ ...FREE, busy: true, progress: `${done} of ${total} done` });
      }
    };
    let problem = "";
    try {
      await work(onStep);
    } catch (error) {
      // When many were being changed, it first says how many of them were done.
      problem =
        error instanceof StoppedHalfWay
          ? `${error.done} of ${error.total} were done, then it stopped. ${problemWords(mapMutationError(error.cause, fallback))}`
          : problemWords(mapMutationError(error, fallback));
    }
    busyRef.current = false;
    setState({ ...FREE, problem });
    sayIfGone(problem);
    return problem === "";
  };
  return { ...state, run };
}
export type Save = ReturnType<typeof useSave>;

/** Goes round a panel. What a person does in it counts, also in a list that it draws elsewhere. */
export function PanelWork({ children }: { children: ReactNode }) {
  const choose = (event: KeyboardEvent | MouseEvent) => {
    if (isChoosing(event)) {
      goOnWorking();
    }
  };
  return (
    <div
      className="contents"
      onClickCapture={choose}
      onInputCapture={goOnWorking}
      onKeyDownCapture={choose}
    >
      {children}
    </div>
  );
}

export function Problem({ children }: { children: string }) {
  return children ? (
    <p className="portal-form-alert" role="alert">
      {children}
    </p>
  ) : null;
}

/** How far a change for many people is. */
export function Progress({ save }: { save: Save }) {
  return save.progress ? (
    <p className="ops-small" role="status">
      {save.progress}. Stay on this page until it is finished.
    </p>
  ) : null;
}

/** A form of a panel: its fields scroll and its buttons stay in view. */
export function PanelForm({
  children,
  extra,
  label,
  onSave,
  problems,
  save,
}: {
  children: ReactNode;
  /** More buttons after the one that saves. */
  extra?: ReactNode;
  label: string;
  onSave: (form: HTMLFormElement) => Answer;
  problems?: () => Record<string, string>;
  save: Save;
}) {
  const id = useId();
  const words = save.busy ? save.progress || "Saving…" : label;
  const send = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    return onSave(event.currentTarget);
  };
  return (
    <PortalForm
      aria-describedby={save.problem ? id : undefined}
      autoComplete="off"
      className="ops-form"
      onSubmit={send}
      problems={problems}
      saving={save.busy}
    >
      <div className="ops-form-fields">{children}</div>
      <footer className="ops-foot" data-foot-bar="true">
        <div className="basis-full empty:hidden" id={id}>
          <Problem>{save.problem}</Problem>
        </div>
        <Button disabled={save.busy} type="submit" variant="primary">
          {words}
        </Button>
        {extra}
      </footer>
    </PortalForm>
  );
}

const PAGE = 60;
/** A long list, drawn a part at a time: the next part comes when its end is scrolled into view. */
export function useShownPart<Row>(rows: readonly Row[], size = PAGE) {
  const [count, setCount] = useState(size);
  const watchEnd = (end: HTMLElement | null) => {
    if (!end) {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setCount(count + size);
      }
    });
    observer.observe(end);
    return () => observer.disconnect();
  };
  // A new part gets a new end, which is looked at afresh when it is in view already.
  const more =
    rows.length > count ? (
      <div aria-hidden="true" className="ops-list-end" key={count} ref={watchEnd} />
    ) : null;
  return { more, part: rows.slice(0, count) };
}
