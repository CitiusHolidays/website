import { PUBLIC_DESTINATIONS } from "@/data/publicDestinations";
import { getTripContactHref } from "@/lib/public/contactIntent";
import Andaman from "@/static/destinations/andaman.webp";
import Bali from "@/static/destinations/bali.webp";
import Dubai from "@/static/destinations/dubai.webp";
import Goa from "@/static/destinations/goa.webp";
import Japan from "@/static/destinations/japan.webp";
import Kerala from "@/static/destinations/kerala.webp";
import Ladakh from "@/static/destinations/ladakh.webp";
import Singapore from "@/static/destinations/singapore.webp";
import Switzerland from "@/static/destinations/switzerland.webp";
import Udaipur from "@/static/destinations/udaipur.webp";

// The home page's place board. Names and descriptions come from the public destination list the
// Concierge also reads; this module only adds each photograph. The photographs are generated
// illustrations of each place, not photos from Citius trips.
const DESTINATION_IMAGES = {
  andaman: Andaman,
  bali: Bali,
  dubai: Dubai,
  goa: Goa,
  japan: Japan,
  kerala: Kerala,
  ladakh: Ladakh,
  singapore: Singapore,
  switzerland: Switzerland,
  udaipur: Udaipur,
};

function withImages(region) {
  return PUBLIC_DESTINATIONS.filter((destination) => destination.region === region).map(
    ({ description, id, name }) => ({
      description,
      href: getTripContactHref(id),
      image: DESTINATION_IMAGES[id],
      name,
    })
  );
}

export const HOME_ABROAD = withImages("international");
export const HOME_INDIA = withImages("domestic");
