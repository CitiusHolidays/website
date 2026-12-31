import { ARRIVAL_PACK_OFFICES, type ArrivalPack, type PackDay } from "./arrivalPack";
import { HEADING_FONT, LOGO } from "./arrivalPackAssets";

/**
 * The Arrival Pack as one web page file: no script and nothing it must fetch, so it opens with no
 * internet and prints on A4. One template for every trip, in the look of the Services page (its bands
 * with a coloured edge, tiles, pills, large rows on hairlines and paper plane) and of the customer app
 * (a white card, and times in a column of their own).
 */

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);
const html = (value: string) => value.replace(/[&<>"']/g, (letter) => ESCAPES.get(letter) ?? "");
const when = (part: string | number | null, build: (text: string) => string) =>
  part ? build(html(String(part))) : "";

const MADE_ON = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

/** Longer than this, a day's title is a sentence and is set as one. */
const TITLE_LENGTH = 48;
/** The office writes a day's stops in one line: "09:00 Old city. 14:30 Fort." */
const NEXT_STOP = /(?<=[.;!?])\s+(?=\d{1,2}:\d{2}\s)|\n+/;
const STOP = /^(\d{1,2}:\d{2}(?:\s*(?:[-–]|to)\s*\d{1,2}:\d{2})?)\s+(\S.*)$/;

function words(text: string) {
  const lines: string[] = [];
  let stops = "";
  const endStops = () => {
    if (stops) {
      lines.push(`<ul class="stops">${stops}</ul>`);
      stops = "";
    }
  };
  for (const line of text.split(NEXT_STOP).filter((part) => part.trim())) {
    const [, time, place] = STOP.exec(line.trim()) ?? [];
    if (time && place) {
      stops += `<li><b>${html(time)}</b><span>${html(place)}</span></li>`;
    } else {
      endStops();
      lines.push(`<p>${html(line)}</p>`);
    }
  }
  endStops();
  return lines.join("");
}

function dayRow({ date, day, details, text, title }: PackDay) {
  const size = title.length > TITLE_LENGTH ? ' class="long"' : "";
  const label = title ? `<p class="pill">${html(day)}</p>` : `<h3 class="pill">${html(day)}</h3>`;
  const heading = title && `<h3${size}>${html(title)}</h3>`;
  const place = when(details.join("\u00a0\u00b7 "), (list) => `<p class="quiet">${list}</p>`);
  return `<li><div class="when">${label}${when(date, (on) => `<p class="quiet">${on}</p>`)}</div><div class="what">${heading}${words(text)}${place}</div></li>`;
}

function plan({ days, planText }: ArrivalPack) {
  const body = planText
    ? `<div class="card plan-text">${html(planText)}</div>`
    : `<ol class="rows">${days.map(dayRow).join("")}</ol>`;
  return `<section><h2 class="band">Day by day</h2>${body}</section>`;
}

function entries(title: string, list: ArrivalPack["flights"]) {
  if (list.length === 0) {
    return "";
  }
  const rows = list.map(
    ({ day, detail, name }) =>
      `<li><div class="when"><p class="pill">${html(day)}</p></div><div class="what entry"><h3>${html(name)}</h3>${when(detail, (place) => `<p class="quiet">${place}</p>`)}</div></li>`
  );
  return `<section class="blue"><h2 class="band">${title}</h2><ul class="rows">${rows.join("")}</ul></section>`;
}

function offices() {
  const rows = ARRIVAL_PACK_OFFICES.map(
    ({ address, city, dialPhone, displayPhone }) =>
      `<li class="card"><h3>${html(city)}</h3><a href="tel:${dialPhone}">${html(displayPhone)}</a><p class="quiet">${html(address)}</p></li>`
  );
  return `<section class="blue last"><h2 class="band">Call Citius</h2><ul class="offices">${rows.join("")}</ul></section>`;
}

/** Lucide's calendar, pin and people, as the site's icons are. */
const ICONS = {
  dates:
    '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  people:
    '<path d="M18 21a8 8 0 0 0-16 0"/><circle cx="10" cy="8" r="5"/><path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3"/>',
  place:
    '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
};

function facts({ dates, destination, title, travellers }: ArrivalPack) {
  const people = travellers ? `${travellers} traveller${travellers === 1 ? "" : "s"}` : "";
  const shown = [
    [ICONS.place, destination === title ? "" : destination],
    [ICONS.dates, dates],
    [ICONS.people, people],
  ] as const;
  const rows = shown.map(([icon, fact]) =>
    when(
      fact,
      (text) =>
        `<li><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${text}</span></li>`
    )
  );
  return `<ul class="facts">${rows.join("")}</ul>`;
}

/** The logo's orange plane, facet by facet as in components/ui/CitiusPlane.js. */
const PLANE = `<svg class="plane" viewBox="0 0 195 140" aria-hidden="true"><path fill="#f7941d" d="M194 0 0 85l47 9L191 1l1 2-98 101 52 16 7-18-20-3-3-2 31-14z"/><path fill="#f47a1f" d="M191 2 48 94v2l35 43 9-33 3-1-2-1z"/><path fill="#ea3f22" d="m106 109-13-3-9 32z"/></svg>`;

/** Up to this many rows, a printed page has room to spare for wider ones. */
const ROOMY_ROWS = 6;

/**
 * Two left edges carry the page. Logo, trip name, pills and every word inside a band or card start on the
 * first: bands and cards hang outside it by `--out`. What belongs to a day, flight or hotel starts on the
 * second, after `--when`. All space is one of four steps: `--in` inside a row, `--row` around a row and
 * under a heading, `--out` beside words in a box, `--sec` between sections. Print only changes the steps
 * and the size of a rem.
 */
const STYLE = `@font-face{font-family:Poppins;font-weight:600;src:url(${HEADING_FONT}) format("woff2")}
:root{color-scheme:light;--paper:#fdfbf7;--night:#0b1026;--ink:#3b4054;--quiet:#5a6074;--line:#0b10261f;--blue:#1a4387;--tint:#cfe3ff;--orange:#f7941d;--warm:#fcecd7;--in:.5rem;--row:1.25rem;--out:1rem;--sec:3rem;--side:1.5rem}
*{box-sizing:border-box;margin:0;padding:0}ul,ol{list-style:none}
body{background:var(--paper);color:var(--ink);font:1rem/1.6 Inter,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3{font-family:Poppins,"Segoe UI",Roboto,sans-serif;font-weight:600;color:var(--night);text-wrap:balance}
p,h1,h3,span,.plan-text{overflow-wrap:anywhere;min-width:0}p{text-wrap:pretty}.quiet{color:var(--quiet);font-size:.875rem;line-height:1.5}
.page{max-width:calc(60rem + 2*var(--side));margin:auto;padding:var(--side) var(--side) var(--sec)}
header{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start}header img{display:block;width:7.5rem;height:auto}.plane{width:7rem}
h1,.facts{grid-column:1/-1}h1{margin-top:var(--sec);font-size:clamp(2.1rem,6vw,3.6rem);line-height:1.08;letter-spacing:-.035em}h1.long{font-size:clamp(1.6rem,3.4vw,2.4rem);line-height:1.2;letter-spacing:-.025em}
.facts{display:flex;flex-wrap:wrap;gap:var(--in) var(--out);margin-top:var(--row);color:var(--night);font-weight:500}.facts li{display:flex;align-items:center;gap:calc(var(--out)/2);min-width:0}.facts span{text-wrap:balance}
.facts svg{flex:none;width:2.75rem;height:2.75rem;padding:.75rem;border-radius:.75rem;background:var(--blue);fill:none;stroke:#fff;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
section{--edge:var(--orange);--band:var(--warm);--on:var(--night);margin-top:var(--sec)}.blue{--edge:var(--blue);--band:var(--tint);--on:#fff}
.band,.card{margin-inline:calc(-1*var(--out));padding:.8rem var(--out)}.band{border-radius:1rem;background:linear-gradient(90deg,var(--edge) .5rem,var(--band) .5rem);font-size:1.4rem;line-height:1.4;letter-spacing:-.025em}
.rows>li{display:grid;gap:var(--in);padding-block:var(--row)}.rows>li+li{border-top:1px solid var(--line)}.rows>li:last-child{padding-bottom:0}
.when{display:flex;flex-wrap:wrap;align-items:center;gap:var(--in);min-width:0}.pill{padding:.25rem .75rem;border-radius:1rem;background:var(--edge);color:var(--on);font:500 .875rem/1.25rem Inter,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums;letter-spacing:0}
.what{display:grid;gap:var(--in);min-width:0;max-width:44rem}.what h3{font-size:1.35rem;line-height:1.3;letter-spacing:-.025em}.what h3.long,.entry h3,.offices h3{font-size:1.1rem;line-height:1.4;letter-spacing:-.015em}
.entry{display:flex;flex-wrap:wrap;align-items:baseline;align-content:center;gap:0 var(--out);max-width:none}
.stops{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--in) var(--out)}.stops li{display:contents}.stops b{color:var(--night);font-weight:600;font-variant-numeric:tabular-nums}
.card{margin-top:var(--row);padding-block:var(--out);background:#fff;border-radius:1.5rem;box-shadow:0 0 0 1px #0b102612,0 1px 2px #0b10260d,0 18px 36px -22px #0b10264d}
.plan-text{white-space:pre-wrap;color:var(--night);line-height:1.7}
.offices{display:grid;gap:var(--out);margin:var(--row) calc(-1*var(--out)) 0}.offices .card{margin:0}.offices a{display:inline-block;padding-block:var(--in);color:var(--blue);font-weight:600;text-underline-offset:.25em}
footer{margin-top:var(--sec);max-width:62ch}
@media print,(min-width:48rem){:root{--out:1.5rem;--sec:4rem;--side:4rem}header{grid-template-columns:minmax(0,1fr) auto;column-gap:var(--out)}header img{width:9.5rem}h1{grid-column:1}.plane{grid-row:1/3;grid-column:2;width:clamp(12rem,30vw,17rem)}
.band{font-size:1.6rem}.what:not(.entry) h3:not(.long){font-size:1.5rem;line-height:1.2}.rows>li{grid-template-columns:9rem minmax(0,1fr);column-gap:var(--out)}.when{flex-direction:column;align-items:flex-start;justify-content:start}.offices{grid-template-columns:repeat(3,minmax(0,1fr))}.plan-text{padding-block:calc(1.25*var(--out))}}
@page{size:A4;margin:10mm 11mm}
@media print{:root{font-size:9.5pt;--in:1mm;--row:3.2mm;--out:4mm;--sec:8mm;--side:4mm}.dense{--row:2mm;--sec:6mm}body{background:#fff;line-height:1.45;letter-spacing:-.01em}.quiet{line-height:1.4}.page{max-width:none;padding-block:0}
header img{width:30mm}.plane{width:44mm}h1{font-size:25pt}h1.long{font-size:17pt}.facts svg{width:7mm;height:7mm;padding:1.7mm;border-radius:1.8mm}.band{padding-block:1.1mm;border-radius:2.5mm;background:linear-gradient(90deg,var(--edge) 1.6mm,var(--band) 1.6mm);font-size:13pt;break-after:avoid}
.what:not(.entry) h3:not(.long){font-size:12pt}.what h3.long,.entry h3,.offices h3{font-size:10.5pt}.pill{padding:.5mm 2.4mm;line-height:1.4}.rows>li,.last,footer{break-inside:avoid}.rows>li:nth-child(2),.rows>li:last-child,footer{break-before:avoid}
.card{border-radius:3mm;box-shadow:inset 0 0 0 .25mm var(--line)}.offices a{text-decoration:none}footer{margin-top:var(--row);max-width:none}}`;

export function renderArrivalPack(pack: ArrivalPack, now: number) {
  const { days, flights, stays } = pack;
  const isDense = days.length + flights.length + stays.length > ROOMY_ROWS;
  const size = pack.title.length > TITLE_LENGTH ? ' class="long"' : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; img-src data:; style-src 'unsafe-inline'"><meta name="robots" content="noindex"><title>${html(pack.title)}, Arrival Pack</title><style>${STYLE}</style></head>
<body${isDense ? ' class="dense"' : ""}><div class="page"><header><img alt="Citius" src="${LOGO}" width="240" height="85">${PLANE}<h1${size}>${html(pack.title)}</h1>${facts(pack)}</header><main>${plan(pack)}${entries("Flights", flights)}${entries("Hotels", stays)}${offices()}</main><footer class="quiet">Downloaded from your Citius Travel Account on ${html(MADE_ON.format(now))}, India time. Plans can change after that, so download it again before you leave.</footer></div></body></html>
`;
}
