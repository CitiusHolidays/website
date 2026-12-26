import type { ReactNode } from "react";
import {
  PhoneCard,
  PhoneEntry,
  PhoneFrame,
  PhoneHeading,
  PhoneText,
  PhoneTick,
} from "../../phone/PhoneFrame";

export interface ChecklistScreenItem {
  detail: string;
  done: boolean;
  id: string;
  title: string;
}

export interface ChecklistScreenGroup {
  /** For example "For you to do" or "Citius does these". */
  heading: string;
  items: ChecklistScreenItem[];
}

/** "Before you go" in the app. */
export function ChecklistScreen({
  caption,
  groups,
}: {
  caption?: ReactNode;
  groups: ChecklistScreenGroup[];
}) {
  return (
    <PhoneFrame caption={caption} title="Before you go">
      {groups.map((group) => (
        <div className="grid gap-3.5" key={group.heading}>
          <PhoneHeading>{group.heading}</PhoneHeading>
          <PhoneCard rows>
            {group.items.map((item) => (
              <PhoneEntry before={<PhoneTick done={item.done} />} key={item.id}>
                <PhoneText size="strong">{item.title}</PhoneText>
                {item.detail ? <PhoneText muted>{item.detail}</PhoneText> : null}
              </PhoneEntry>
            ))}
          </PhoneCard>
        </div>
      ))}
    </PhoneFrame>
  );
}
