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
  return text
    .split(NEXT_STOP)
    .filter((line) => line.trim())
    .map((line) => {
      const [, time, place] = STOP.exec(line.trim()) ?? [];
      return time && place
        ? `<p class="stop"><b>${html(time)}</b><span>${html(place)}</span></p>`
        : `<p>${html(line)}</p>`;
    })
    .join("");
}

function dayRow({ day, details, text, title }: PackDay) {
  const size = title.length > TITLE_LENGTH ? ' class="long"' : "";
  const heading = title
    ? `<p class="pill">${html(day)}</p><div><h3${size}>${html(title)}</h3>${words(text)}</div>`
    : `<h3 class="pill">${html(day)}</h3><div>${words(text)}</div>`;
  const aside = details.map((detail) => `<p>${html(detail)}</p>`).join(" ");
  return `<li>${heading}${aside && `<div class="aside">${aside}</div>`}</li>`;
}

function plan({ days, planText }: ArrivalPack) {
  const body = planText
    ? `<div class="card plan-text">${html(planText)}</div>`
    : `<ol class="days${days.some(({ details }) => details.length > 0) ? " wide" : ""}">${days.map(dayRow).join("")}</ol>`;
  return `<section><h2 class="band">Day by day</h2>${body}</section>`;
}

function entries(title: string, list: ArrivalPack["flights"]) {
  if (list.length === 0) {
    return "";
  }
  const rows = list.map(
    ({ day, detail, name }) =>
      `<li><p class="pill">${html(day)}</p><div><h3>${html(name)}</h3>${when(detail, (place) => `<p>${place}</p>`)}</div></li>`
  );
  return `<section class="blue"><h2 class="band">${title}</h2><ul class="entries">${rows.join("")}</ul></section>`;
}

function offices() {
  const rows = ARRIVAL_PACK_OFFICES.map(
    ({ address, city, dialPhone, displayPhone }) =>
      `<li class="card"><h3>${html(city)}</h3><a href="tel:${dialPhone}">${html(displayPhone)}</a><p>${html(address)}</p></li>`
  );
  return `<section class="blue"><h2 class="band">Call Citius</h2><ul class="offices">${rows.join("")}</ul></section>`;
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

const STYLE = `@font-face{font-family:Poppins;font-weight:600;src:url(${HEADING_FONT}) format("woff2")}
:root{color-scheme:light;--paper:#fdfbf7;--night:#0b1026;--ink:#0b1026c7;--line:#0b10261f;--blue:#1a4387;--tint:#cfe3ff;--orange:#f7941d;--warm:#fcecd7}
*{box-sizing:border-box;margin:0;padding:0}ul,ol{list-style:none}
body{background:var(--paper);color:var(--ink);font:16px/1.65 Inter,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3{font-family:Poppins,"Segoe UI",Roboto,sans-serif;font-weight:600;color:var(--night);text-wrap:balance}
p,h1,h3,.plan-text{overflow-wrap:anywhere}p{text-wrap:pretty}
.page{position:relative;overflow:hidden;max-width:76rem;margin:auto;padding:0 1rem 3rem}
header{position:relative;padding:1.75rem 0 2.5rem}header img{display:block;width:120px;height:auto}
h1{margin-top:6.5rem;max-width:17ch;font-size:clamp(2.1rem,5.4vw,4rem);line-height:1.06;letter-spacing:-.035em}h1.long{max-width:26ch;font-size:clamp(1.7rem,3.8vw,2.75rem);line-height:1.12}
.plane{position:absolute;top:1.25rem;right:-2.75rem;width:12.5rem}
.facts{display:grid;gap:.75rem;margin-top:1.75rem;color:var(--night);font-weight:500}.facts li{display:flex;align-items:center;gap:.75rem;min-width:0}.facts span{min-width:0;overflow-wrap:anywhere}
.facts svg{flex:none;width:2.75rem;height:2.75rem;padding:.75rem;border-radius:.75rem;background:var(--blue);fill:none;stroke:#fff;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
section{--edge:var(--orange);--band:var(--warm);--on:var(--night);margin-top:3rem}.blue{--edge:var(--blue);--band:var(--tint);--on:#fff}main>section:first-child{margin-top:0}
.band{padding:.9rem 1.25rem .9rem 1.5rem;border-radius:1rem;background:linear-gradient(90deg,var(--edge) .5rem,var(--band) .5rem);font-size:clamp(1.25rem,2vw,1.6rem);line-height:1.5;letter-spacing:-.025em}
.pill{place-self:start;padding:.25rem .75rem;border-radius:1rem;background:var(--edge);color:var(--on);font:500 .875rem/1.25rem Inter,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums}
.days li,.entries li{display:grid;gap:.6rem;padding:1.35rem .25rem;border-bottom:1px solid var(--line)}
.days h3{font-size:clamp(1.35rem,2.4vw,1.85rem);line-height:1.15;letter-spacing:-.03em}.days h3.long{font-size:1.15rem;line-height:1.4;letter-spacing:-.015em}.days h3.pill{font-size:.875rem;line-height:1.25rem;letter-spacing:0}
.days h3+p{margin-top:.5rem}.stop{display:grid;grid-template-columns:auto 1fr;gap:.75rem;padding-top:.3rem}.stop b{min-width:3rem;color:var(--night);font-weight:600;font-variant-numeric:tabular-nums}
.aside{font-size:.9375rem}.aside p:first-child{color:var(--night);font-weight:500}.entries h3{font-size:1.15rem;line-height:1.4;letter-spacing:-.015em}
.card{background:#fff;border-radius:1.5rem;padding:1.25rem;box-shadow:0 0 0 1px #0b102612,0 1px 2px #0b10260d,0 18px 36px -22px #0b10264d}
.plan-text{margin-top:.75rem;white-space:pre-wrap;color:var(--night);line-height:1.75}
.offices{display:grid;gap:.75rem;margin-top:.75rem}.offices h3{font-size:1.15rem;line-height:1.4}.offices a{display:inline-block;padding:.5rem 0;color:var(--blue);font-weight:600;text-underline-offset:.25em}.offices p{font-size:.875rem;line-height:1.55}
footer{margin-top:2rem;max-width:62ch;font-size:.875rem}
@media (min-width:48rem){.page{padding:0 2.5rem 4rem}header{padding:2.5rem 0 3.5rem}header img{width:150px}h1{margin-top:7rem}.plane{top:3rem;right:0;width:min(27rem,36vw)}h1{max-width:min(17ch,100% - min(26rem,38vw))}h1.long{max-width:min(26ch,100% - min(28rem,38vw))}
.facts{display:flex;flex-wrap:wrap;gap:1rem 2.25rem;max-width:calc(100% - min(26rem,38vw))}.days li,.entries li{grid-template-columns:7.5rem minmax(0,1fr);gap:1.5rem;padding:1.35rem 1.25rem}.days li>div:nth-child(2){max-width:62ch}
.days.wide li{grid-template-columns:7.5rem minmax(0,1fr) 17rem}.pill{margin-top:.2rem}.entries li{grid-template-columns:9rem minmax(0,1fr)}.aside{grid-column:2}.wide .aside{grid-column:auto}
.offices{grid-template-columns:repeat(3,minmax(0,1fr))}.plan-text{padding:2rem 2.25rem}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(20rem,1fr));gap:0 2.5rem}}
@page{size:A4;margin:13mm}
@media print{body{background:#fff;font-size:9.5pt;line-height:1.45}.page{max-width:none;padding:0;overflow:visible}header{padding:0 0 6mm}header img{width:30mm}h1{margin-top:9mm;font-size:25pt}h1.long{font-size:18pt}h1,h1.long,.facts{max-width:calc(100% - 48mm)}.plane{top:0;right:0;width:46mm}
.facts{display:flex;flex-wrap:wrap;gap:2mm 7mm;margin-top:5mm}.facts li{gap:2mm}.facts svg{width:7mm;height:7mm;padding:1.7mm;border-radius:1.8mm}
section{margin-top:5.5mm}.band{padding:1.6mm 4mm 1.6mm 5mm;border-radius:2.5mm;background:linear-gradient(90deg,var(--edge) 1.6mm,var(--band) 1.6mm);font-size:13pt;break-after:avoid}
.days li,.entries li{grid-template-columns:23mm minmax(0,1fr);gap:4mm;padding:1.9mm 1mm;break-inside:avoid}.entries li{grid-template-columns:33mm minmax(0,1fr)}.days.wide li{grid-template-columns:23mm minmax(0,1fr) 48mm}.aside{grid-column:2;font-size:8.5pt}.wide .aside{grid-column:auto}.aside p{display:inline}.aside p+p::before{content:"· "}
.days h3{font-size:12pt}.days h3.long,.entries h3,.offices h3{font-size:10.5pt}.days h3+p{margin-top:.8mm}.stop{gap:2.5mm;padding-top:.4mm}.stop b{min-width:10mm}.pill,.days h3.pill{margin:0;padding:.5mm 2.4mm;font-size:8.5pt;line-height:1.4}
.card{padding:3.5mm;border-radius:3mm;box-shadow:inset 0 0 0 .25mm var(--line)}.plan-text{margin-top:2.5mm}.pair{display:grid;grid-template-columns:1fr 1fr;gap:0 6mm}
.offices{grid-template-columns:repeat(3,minmax(0,1fr));gap:3mm;margin-top:2.5mm;break-inside:avoid}.offices a{padding:.6mm 0;text-decoration:none}.offices p,footer{font-size:8pt}footer{margin-top:5mm;max-width:none}}`;

export function renderArrivalPack(pack: ArrivalPack, now: number) {
  const pair = entries("Flights", pack.flights) + entries("Hotels", pack.stays);
  const size = pack.title.length > TITLE_LENGTH ? ' class="long"' : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; img-src data:; style-src 'unsafe-inline'"><meta name="robots" content="noindex"><title>${html(pack.title)}, Arrival Pack</title><style>${STYLE}</style></head>
<body><div class="page"><header><img alt="Citius" src="${LOGO}" width="240" height="85">${PLANE}<h1${size}>${html(pack.title)}</h1>${facts(pack)}</header><main>${plan(pack)}${pair && `<div class="pair">${pair}</div>`}${offices()}</main><footer>Downloaded from your Citius Travel Account on ${html(MADE_ON.format(now))}, India time. Plans can change after that, so download it again before you leave.</footer></div></body></html>
`;
}
