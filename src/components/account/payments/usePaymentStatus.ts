import { useEffect, useRef, useState } from "react";
import { askForStatus, type StatusAnswer } from "./paymentRequests";
import {
  CHECKING_NOTICE,
  NO_ANSWER_NOTICE,
  type PaymentNoticeView,
  refusalNotice,
  statusNotice,
} from "./paymentView";

const ASK_EVERY_MS = 4000;
/** After this long the customer gets a button instead. */
const ASK_FOR_MS = 60_000;

/** The money is with us, so nothing less may replace it. */
function isPaid(answer: StatusAnswer) {
  return (
    answer.kind === "status" && ["paid", "part_refunded", "refunded"].includes(answer.status.state)
  );
}

/** A page that closed unpaid can still turn out to be paid, so that one is asked about again. */
const isSettled = (answer: StatusAnswer) => answer.kind === "refused" || isPaid(answer);

function noticeOf(answer: StatusAnswer): PaymentNoticeView {
  switch (answer.kind) {
    case "refused":
      return refusalNotice(answer.refusal);
    case "status":
      return statusNotice(answer.status);
    default:
      return NO_ANSWER_NOTICE;
  }
}

interface Heard {
  answer: StatusAnswer;
  /** Which request it answers, in the order they were sent. */
  asked: number;
  paymentId: string;
  turn: string;
}

/** What to say while a turn runs, and once it is over. An older answer stands in where it may. */
function knownNotice(last: Heard | null, turn: string, isOver: boolean) {
  if (last && (last.turn === turn || isPaid(last.answer))) {
    return noticeOf(last.answer);
  }
  if (isOver) {
    return NO_ANSWER_NOTICE;
  }
  const isUnpaid = last?.answer.kind === "status" && last.answer.status.state === "failed";
  return last && !isUnpaid ? noticeOf(last.answer) : CHECKING_NOTICE;
}

/**
 * What became of one payment. It asks at once, then every few seconds for a minute, and again when
 * asked to or when `received` changes: money that came in can be this payment's. The minute ends
 * also when a request never answers. An answer that comes late still counts, unless a newer request
 * was answered before it.
 */
export function usePaymentStatus(
  paymentId: string | null,
  /** What has come in on the invoices on the screen. */
  received: string
) {
  const [heard, setHeard] = useState<Heard | null>(null);
  const [round, setRound] = useState(0);
  /** The turn of asking that has ended. */
  const [ended, setEnded] = useState("");
  const askedRef = useRef(0);
  const turn = `${paymentId} ${round} ${received}`;

  useEffect(() => {
    if (!paymentId) {
      return;
    }
    const until = Date.now() + ASK_FOR_MS;
    let waiting = false;
    let over = false;
    const end = () => {
      over = true;
      setEnded(turn);
    };
    const hear = (asked: number, answer: StatusAnswer) => {
      waiting = false;
      setHeard((current) =>
        current && current.asked > asked ? current : { answer, asked, paymentId, turn }
      );
      if (!over && (isSettled(answer) || Date.now() >= until)) {
        end();
      }
    };
    const ask = () => {
      if (over) {
        return;
      }
      if (!waiting) {
        waiting = true;
        askedRef.current += 1;
        const asked = askedRef.current;
        askForStatus(paymentId).then((answer) => hear(asked, answer));
      } else if (Date.now() >= until) {
        end();
      }
    };
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [paymentId, turn]);

  const isOver = ended === turn;
  const last = heard?.paymentId === paymentId ? heard : null;
  const known = knownNotice(last, turn, isOver);
  return {
    checkAgain: () => setRound((current) => current + 1),
    /** No button while it still asks by itself. */
    notice:
      paymentId === null
        ? null
        : { ...known, action: !isOver && known.action === "check_again" ? "none" : known.action },
    status: last?.answer.kind === "status" ? last.answer.status : null,
  };
}
