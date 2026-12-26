import {
  PhoneButton,
  PhoneCard,
  PhoneFrame,
  PhoneHeading,
  PhoneMail,
  PhoneText,
} from "../../phone/PhoneFrame";
import type { InviteLetter } from "./inviteWords";

function captionOf(letter: InviteLetter | null, nobody: boolean) {
  if (letter) {
    return "Each traveller reads their own name, and their group's own place and dates.";
  }
  return nobody
    ? "The invitation shows here once this trip has a traveller marked as an adult."
    : undefined;
}

/** The invitation as it arrives in the traveller's email. Never the real link. */
export function InviteScreen({
  letter,
  nobody,
}: {
  /** Null while it loads, and when there is nobody it could go to. */
  letter: InviteLetter | null;
  /** The travellers are here, and none of them can be invited. */
  nobody: boolean;
}) {
  return (
    <PhoneFrame bare caption={captionOf(letter, nobody)}>
      <PhoneMail>
        {letter ? (
          <>
            <PhoneText muted size="small">
              {letter.sender}
            </PhoneText>
            <PhoneHeading>{letter.subject}</PhoneHeading>
            <PhoneText size="lead">{letter.greeting}</PhoneText>
            <PhoneText>{letter.body}</PhoneText>
            {letter.details.length > 0 ? (
              <PhoneCard>
                {letter.details.map(({ label, value }) => (
                  <div key={label}>
                    <PhoneText muted size="small">
                      {label}
                    </PhoneText>
                    <PhoneText>{value}</PhoneText>
                  </div>
                ))}
              </PhoneCard>
            ) : null}
            <PhoneButton>{letter.button}</PhoneButton>
            <PhoneText muted>{letter.closing}</PhoneText>
          </>
        ) : null}
      </PhoneMail>
    </PhoneFrame>
  );
}
