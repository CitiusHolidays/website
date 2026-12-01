import Image from "next/image";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import arpan from "@/static/team/arpan.webp";

const memorialParagraphs = [
  "Arpan Mitra founded Citius Holidays after leaving a successful career at Mahindra & Mahindra. He built the company on purpose, values, and careful service.",
  "What started as a solo dream soon became a shared mission, as Arpan's childhood friends joined him to shape a workplace where ideas thrived and people mattered.",
  "On 16th June 2023, we lost Arpan far too soon. His vision, leadership, and love for travel continue to guide us every day.",
  "He may be gone, but his influence continues — in the programmes we plan, the culture he built, and the standards he set.",
];

/** The founder's memorial: a plain paper section with his photograph, the words, and nothing that moves. */
export default function FounderMemorial() {
  return (
    <section
      aria-labelledby="founder-title"
      className="bg-public-paper py-20 text-public-ink lg:py-28"
    >
      <div className={`${PUBLIC_FRAME} grid gap-12 lg:grid-cols-12 lg:items-center lg:gap-16`}>
        <figure className="mx-auto w-full max-w-xs lg:col-span-4 lg:col-start-2 lg:mx-0 lg:max-w-none">
          <div className="relative aspect-[4/5] overflow-hidden rounded-[1.75rem] bg-[#10295a]">
            <Image
              alt="Shri Arpan Mitra"
              className="object-cover"
              fill
              sizes="(max-width: 1023px) 320px, 30vw"
              src={arpan}
              style={{ objectPosition: "center 25%" }}
            />
          </div>
          <figcaption className="mt-4 flex items-baseline justify-between gap-4 text-public-ink/60 text-sm">
            <span className="font-medium text-public-ink">Founder, Citius Holidays</span>
            <span className="tabular-nums">2008 – 2023</span>
          </figcaption>
        </figure>

        <div className="lg:col-span-6 lg:col-start-6">
          <h2 className={`max-w-[18ch] ${PUBLIC_SECTION_TITLE}`} id="founder-title">
            In loving memory of Shri Arpan Mitra
          </h2>
          <div className="mt-8 max-w-[60ch] space-y-5 text-base text-public-ink/80 leading-7 sm:text-lg sm:leading-8">
            {memorialParagraphs.map((paragraph) => (
              <p className="text-pretty" key={paragraph.slice(0, 24)}>
                {paragraph}
              </p>
            ))}
          </div>
          <p className="mt-8 border-public-ink/12 border-t pt-6 font-heading font-semibold text-lg text-public-night">
            Forever in our hearts.
            <span className="ml-2 font-normal font-sans text-base text-public-ink/60">
              Team Citius Holidays
            </span>
          </p>
        </div>
      </div>
    </section>
  );
}
