import type { ReactNode } from "react";
import { PhoneCard, PhoneFrame, PhoneMessage, PhoneText } from "../../phone/PhoneFrame";

export interface UpdatesScreenMessage {
  body: string;
  /** Who sent it and when, as the app writes it. */
  from: string;
  id: string;
}

/** "Updates" in the app: newest first. */
export function UpdatesScreen({
  caption,
  messages,
}: {
  caption?: ReactNode;
  messages: UpdatesScreenMessage[];
}) {
  return (
    <PhoneFrame caption={caption} title="Updates">
      {messages.length > 0 ? (
        <PhoneCard rows>
          {messages.map((message) => (
            <PhoneMessage key={message.id}>
              <PhoneText size="lead">{message.body}</PhoneText>
              <PhoneText muted size="small">
                {message.from}
              </PhoneText>
            </PhoneMessage>
          ))}
        </PhoneCard>
      ) : (
        // The app's own words for an empty list (citius-app, i18n/locales/en.ts, "trip.noUpdates").
        <PhoneText muted>No updates yet. Messages from your tour manager appear here.</PhoneText>
      )}
    </PhoneFrame>
  );
}
