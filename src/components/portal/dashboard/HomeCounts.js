import { ArrowDown, ArrowUp } from "lucide-react";
import { PortalFigureStrip } from "@/components/portal/PortalFigureStrip";
import { HomeSection } from "./HomeSection";

const CHANGE_ARROWS = { down: ArrowDown, up: ArrowUp };

/** An arrow and a number for a change, a few words for any other fact. The whole is in the title. */
function FigureRemark({ direction, full, short }) {
  if (full === short) {
    return short;
  }
  const Arrow = CHANGE_ARROWS[direction];
  // Unlike a list cell, a tile can be too narrow for the words, so they may wrap.
  return (
    <>
      <span aria-hidden className={Arrow ? "inline-flex items-center gap-1" : ""} title={full}>
        {Arrow ? <Arrow size={14} /> : null}
        {short}
      </span>
      <span className="sr-only">{full}</span>
    </>
  );
}

/**
 * Up to six totals, each with one plain remark and a link to the rows it counts. The heading names the
 * chosen `period`: its control is a screen further up, and these figures follow it.
 */
export function HomeCounts({ metrics, note, period }) {
  if (!metrics.length) {
    return null;
  }
  const figures = metrics.map((metric) => ({
    ...metric,
    remark: metric.remark ? <FigureRemark {...metric.remark} /> : null,
  }));
  return (
    <HomeSection note={note} title={period ? `Totals, ${period}` : "Totals"}>
      <PortalFigureStrip className="mt-4" figures={figures} />
    </HomeSection>
  );
}
