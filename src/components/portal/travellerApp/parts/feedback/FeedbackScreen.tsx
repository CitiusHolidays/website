import type { ReactNode } from "react";
import { PhoneButton, PhoneCard, PhoneFrame, PhoneText } from "../../phone/PhoneFrame";

/** The form in the app: its questions, each with an empty box. Without questions there is no form. */
export function FeedbackScreen({
  caption,
  questions,
}: {
  caption?: ReactNode;
  /** Null while no traveller has the form. */
  questions: string[] | null;
}) {
  return (
    <PhoneFrame caption={caption} title="Your feedback">
      {questions?.map((question) => (
        <div className="grid gap-2" key={question}>
          <PhoneText size="strong">{question}</PhoneText>
          <PhoneCard>
            <div className="h-7" />
          </PhoneCard>
        </div>
      ))}
      {questions ? <PhoneButton>Send</PhoneButton> : null}
    </PhoneFrame>
  );
}
