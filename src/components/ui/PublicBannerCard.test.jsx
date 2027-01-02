import { expect, test } from "bun:test";
import { MapPin } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import PublicBannerCard from "./PublicBannerCard";

test("a banner card shows its title, its words and every button it is given", () => {
  const shown = renderToStaticMarkup(
    <PublicBannerCard
      actions={
        <>
          <a href="tel:+910000000000">Call</a>
          <a href="/map">Directions</a>
        </>
      }
      banner="/images/office.webp"
      icon={MapPin}
      title={<h3>Pune office</h3>}
    >
      <p>Open from ten</p>
    </PublicBannerCard>
  );
  for (const part of ["Pune office", "Open from ten", 'href="tel:+910000000000"', 'href="/map"']) {
    expect(shown).toContain(part);
  }
});
