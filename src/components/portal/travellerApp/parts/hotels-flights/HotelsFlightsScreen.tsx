import { MapPin, Phone } from "lucide-react";
import {
  PhoneCard,
  PhoneFrame,
  PhoneHeading,
  PhoneNote,
  PhonePill,
  PhonePills,
  PhoneText,
  PhoneTimed,
} from "../../phone/PhoneFrame";
import type { Hotel } from "./hotelFields";
import { appLegLine, appStayLine, type Flight, legRoute } from "./tripWords";

function Stay({ hotel }: { hotel: Hotel }) {
  const { address, mapPlace, name, phone, travellerNote } = hotel;
  return (
    <PhoneCard>
      <PhoneText size="strong">{name}</PhoneText>
      <PhoneText muted>{appStayLine(hotel)}</PhoneText>
      {address ? (
        <div className="mt-2">
          <PhoneText>{address}</PhoneText>
        </div>
      ) : null}
      {travellerNote ? (
        <div className="mt-3">
          <PhoneNote>{travellerNote}</PhoneNote>
        </div>
      ) : null}
      {mapPlace || phone ? (
        <div className="mt-3">
          <PhonePills>
            {mapPlace ? (
              <PhonePill>
                <MapPin size={17} />
                Map
              </PhonePill>
            ) : null}
            {phone ? (
              <PhonePill>
                <Phone size={17} />
                Call
              </PhonePill>
            ) : null}
          </PhonePills>
        </div>
      ) : null}
    </PhoneCard>
  );
}

/** "Hotels and flights" in the app: the traveller's stays, then the traveller's own flights. */
export function HotelsFlightsScreen({
  caption,
  flights,
  hotels,
}: {
  caption: string | null;
  flights: readonly Flight[];
  hotels: readonly Hotel[];
}) {
  return (
    <PhoneFrame caption={caption} title="Hotels and flights">
      {hotels.length > 0 ? (
        <PhoneHeading>{hotels.length === 1 ? "Your hotel" : "Your hotels"}</PhoneHeading>
      ) : null}
      {hotels.map((hotel) => (
        <Stay hotel={hotel} key={hotel.id} />
      ))}
      {flights.length > 0 ? (
        <>
          <PhoneHeading>Your flights</PhoneHeading>
          <PhoneCard rows>
            {flights.flatMap(({ legs, route }) =>
              legs.map((leg) => (
                <PhoneTimed key={leg.id} time={leg.departTime ?? ""}>
                  <PhoneText size="strong">{legRoute(leg, route)}</PhoneText>
                  <PhoneText muted>{appLegLine(leg)}</PhoneText>
                  <PhoneText muted>
                    {leg.airline} {leg.flightNumber}
                  </PhoneText>
                </PhoneTimed>
              ))
            )}
          </PhoneCard>
        </>
      ) : null}
    </PhoneFrame>
  );
}
