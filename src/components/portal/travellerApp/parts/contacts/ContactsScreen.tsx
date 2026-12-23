import { Phone } from "lucide-react";
import { PhoneCard, PhoneEntry, PhoneFrame, PhoneHeading, PhoneText } from "../../phone/PhoneFrame";

export interface ContactsScreenPerson {
  /** What they help with, or a tour manager's word to the travellers. */
  about: string;
  id: string;
  name: string;
  /** Empty for a tour manager without a number: the app then has nothing to call. */
  phone: string;
}

function People({ people }: { people: ContactsScreenPerson[] }) {
  return (
    <PhoneCard rows>
      {people.map((person) => (
        <PhoneEntry after={person.phone ? <Phone size={20} /> : null} key={person.id}>
          <PhoneText size="strong">{person.name}</PhoneText>
          {person.about ? <PhoneText muted>{person.about}</PhoneText> : null}
          {person.phone ? (
            <PhoneText muted size="small">
              {person.phone}
            </PhoneText>
          ) : null}
        </PhoneEntry>
      ))}
    </PhoneCard>
  );
}

/** "Who to call" in the app: the traveller's tour managers, then the contacts the office shows. */
export function ContactsScreen({
  managers,
  people,
}: {
  managers: ContactsScreenPerson[];
  people: ContactsScreenPerson[];
}) {
  return (
    <PhoneFrame
      caption={managers.length + people.length === 0 ? "Travellers have nobody to call yet." : null}
      title="Who to call"
    >
      {managers.length > 0 ? (
        <>
          <PhoneHeading>
            {managers.length === 1 ? "Your tour manager" : "Your tour managers"}
          </PhoneHeading>
          <People people={managers} />
        </>
      ) : null}
      {people.length > 0 ? (
        <>
          <PhoneHeading>On this trip</PhoneHeading>
          <People people={people} />
        </>
      ) : null}
    </PhoneFrame>
  );
}
