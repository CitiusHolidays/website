import { useEffect, useState } from "react";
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

function isSettled(answer: StatusAnswer) {
  return (
    answer.kind === "refused" ||
    (answer.kind === "status" && !["processing", "waiting"].includes(answer.status.state))
  );
}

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

/**
 * What became of one payment. It asks at once, then every few seconds for a minute, and again when
 * asked to. An answer that comes after the next turn began is dropped.
 */
export function usePaymentStatus(paymentId: string | null) {
  const [answered, setAnswered] = useState<{ answer: StatusAnswer; paymentId: string } | null>(
    null
  );
  const [round, setRound] = useState(0);
  /** The turn of asking that has ended, by payment and round. */
  const [ended, setEnded] = useState("");
  const turn = `${paymentId} ${round}`;

  useEffect(() => {
    if (!paymentId) {
      return;
    }
    const until = Date.now() + ASK_FOR_MS;
    let waiting = false;
    let over = false;
    const hear = (answer: StatusAnswer) => {
      waiting = false;
      if (over) {
        return;
      }
      setAnswered({ answer, paymentId });
      if (isSettled(answer) || Date.now() >= until) {
        over = true;
        setEnded(turn);
      }
    };
    const ask = () => {
      if (!(waiting || over)) {
        waiting = true;
        askForStatus(paymentId).then(hear);
      }
    };
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [paymentId, turn]);

  const asking = ended !== turn;
  const last = answered?.paymentId === paymentId ? answered.answer : null;
  const known = last ? noticeOf(last) : CHECKING_NOTICE;
  return {
    checkAgain: () => setRound((current) => current + 1),
    /** No button while it still asks by itself. */
    notice:
      paymentId === null
        ? null
        : { ...known, action: asking && known.action === "check_again" ? "none" : known.action },
    status: last?.kind === "status" ? last.status : null,
  };
}
