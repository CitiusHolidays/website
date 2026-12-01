import { Phone } from "lucide-react";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import TeamMember from "@/components/ui/TeamMember";
import ValuesCard from "@/components/ui/ValuesCard";
import { PUBLIC_COMPANY_STATS } from "@/data/publicCompanyFacts";
import { getPublicOffices } from "@/data/publicContacts";

/**
 * The About page below the hero (`AboutHero.js`, the team photograph on Citius blue): the record
 * and the three offices, the directors, then what we work towards and the values back on blue.
 * Each section has one job and plenty of room; nothing sits in a box unless it has to.
 */

const offices = getPublicOffices("contact");

const RECORD_ORDER = [
  "Years in Business",
  "Travellers Served",
  "Global Destinations",
  "Corporate Partners",
];

const recordFigures = RECORD_ORDER.map((label) => ({
  label,
  value: PUBLIC_COMPANY_STATS.find((stat) => stat.label === label)?.value.toLocaleString("en-IN"),
}));

const teamMembers = [
  {
    bio: "Kushmesh co-founded Citius Holidays after 14 years in leadership roles at ASHIMA Ltd., Welspun, Portico India, and Raymond Ltd., driving sales, retail, and startup operations across India. An MTech in Geophysics from BHU, he brings analytical rigour to itinerary design and corporate programme planning. From Himalayan base camps to multi-city offsites, he has led Citius's growth since the company's early years.",
    image: "/images/about/avatar-kushmesh.webp",
    name: "Kushmesh Chowdhury",
  },
  {
    bio: "Divyanshu Sharma spent a decade in sales and marketing at Ciba Vision–Novartis, Dabur, Abbott, Strides Arcolab, and Merck before turning to entrepreneurship in 2013. As Director at Citius, he oversees systems, processes, HR, and training. An alumnus of IIM Bangalore and BHU, he focuses on operational consistency across every programme the company delivers.",
    image: "/images/about/avatar-divyanshu.webp",
    name: "Divyanshu Sharma",
  },
  {
    bio: "With over 28 years in hospitality, Olyvia Basuray is the only Director at Citius Holidays with a core background in hotels and guest services. She has led the company's South India expansion — recruiting regional teams, building supplier relationships, and setting service standards for both corporate and leisure programmes.",
    image: "/images/about/avatar-olyvia.webp",
    name: "Olyvia Basuray",
    quote: "Becoming number one is easier than remaining number one.",
    quoteAuthor: "Bill Bradley",
  },
  {
    bio: "Based in Kolkata, Rosy Mitra joined Citius Holidays's leadership team in 2023 and leads growth in mass travel and the cement industry segment. With over two decades in service delivery, marketing, and talent acquisition — including nearly 20 years as Head Recruiter at Altius (now Avanade) — she brings operational depth and people-focused leadership to the company's regional expansion.",
    image: "/images/about/avatar-rosy.webp",
    name: "Rosy Mitra",
  },
];

const beliefs = [
  {
    body: "To strengthen the MICE travel ecosystem through reliable programmes, long-term partnerships, and practical delivery on every trip we plan.",
    title: "Our Goal",
  },
  {
    body: "To be a trusted name in MICE travel — known for consistent delivery, clear communication, and programmes that work for clients and partners alike.",
    title: "Our Vision",
  },
  {
    body: "At Citius Holidays, we plan MICE programmes that combine creative itinerary design with reliable logistics. We help organisations mark milestones, run effective offsites, and keep delegate travel straightforward from booking to return.",
    title: "Our Mission",
  },
];

/** A heading on the left and its content on the right, the rhythm every light section shares. */
const SPLIT = "grid gap-8 lg:grid-cols-12 lg:gap-10";
const SPLIT_HEADING = "lg:col-span-4";
const SPLIT_BODY = "lg:col-span-8";

const SMALL_SECTION_TITLE =
  "text-balance font-heading font-semibold text-[clamp(1.6rem,2.4vw,2.15rem)] leading-[1.1] tracking-[-0.03em]";

function Record() {
  return (
    <div className={SPLIT}>
      <div className={SPLIT_HEADING}>
        <h2 className={`${SMALL_SECTION_TITLE} text-public-night`} id="about-record-title">
          Our record
        </h2>
      </div>
      <dl className={`${SPLIT_BODY} grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4 sm:gap-x-8`}>
        {recordFigures.map((figure) => (
          <div className="border-public-ink/15 border-t pt-4" key={figure.label}>
            <dt className="text-public-ink/65 text-sm leading-6">{figure.label}</dt>
            <dd className="mt-1 font-heading font-semibold text-[clamp(1.75rem,2.6vw,2.25rem)] text-public-blue tabular-nums leading-tight tracking-[-0.03em]">
              {figure.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Offices() {
  return (
    <div className={SPLIT}>
      <div className={SPLIT_HEADING}>
        <h2 className={`${SMALL_SECTION_TITLE} text-public-night`} id="about-offices-title">
          Three offices
        </h2>
      </div>
      <ul className={`${SPLIT_BODY} grid gap-8 sm:grid-cols-3 sm:gap-8`}>
        {offices.map((office) => (
          <li className="border-public-ink/15 border-t pt-4" key={office.id}>
            <h3 className="font-heading font-semibold text-lg text-public-night">{office.city}</h3>
            <address className="mt-2 text-pretty text-public-ink/72 text-sm not-italic leading-6">
              {office.address.contact}
            </address>
            <a
              className="mt-2 -ml-1 inline-flex min-h-11 items-center gap-2 rounded-full px-1 font-medium text-public-blue text-sm tabular-nums transition-colors duration-150 hover:text-public-orange-ink focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2"
              href={`tel:${office.dialPhone}`}
            >
              <Phone aria-hidden="true" className="size-4" />
              {office.displayPhone}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The record and the offices on paper, straight under the photograph. */
export function AboutRecordAndOffices() {
  return (
    <section
      aria-label="Our record and offices"
      className="bg-public-paper pt-16 pb-20 text-public-ink lg:pt-24 lg:pb-28"
    >
      <div className={`${PUBLIC_FRAME} grid gap-16 lg:gap-20`}>
        <Record />
        <Offices />
      </div>
    </section>
  );
}

export function AboutDirectors() {
  return (
    <AnimatedSection
      aria-labelledby="directors-title"
      className="border-public-ink/10 border-t bg-public-surface py-20 text-public-ink lg:py-28"
    >
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-5 lg:grid-cols-12 lg:gap-10">
          <h2
            className={`${SMALL_SECTION_TITLE} text-public-night lg:col-span-4`}
            id="directors-title"
          >
            Our directors
          </h2>
          <p className="max-w-[46ch] text-pretty text-base text-public-ink/75 leading-7 lg:col-span-6 lg:col-start-5">
            Our Directors lead MICE programmes, corporate travel, and regional expansion across
            India.
          </p>
        </div>
        <ul className="mt-12 grid grid-cols-1 gap-x-8 gap-y-12 sm:grid-cols-2 lg:mt-16 lg:grid-cols-4 lg:gap-x-10">
          {teamMembers.map((member) => (
            <li key={member.name}>
              <TeamMember member={member} />
            </li>
          ))}
        </ul>
      </div>
    </AnimatedSection>
  );
}

/** Goal, vision and mission, then the values, on Citius blue under the travel doodles. */
export function AboutBeliefs() {
  return (
    <section
      className={`relative isolate overflow-hidden ${PUBLIC_APP_BLUE} py-20 text-white lg:py-28`}
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />

      <div className={`${PUBLIC_FRAME} grid gap-20 lg:gap-28`}>
        <AnimatedSection aria-labelledby="beliefs-title" className={SPLIT}>
          <div className={SPLIT_HEADING}>
            <h2 className={SMALL_SECTION_TITLE} id="beliefs-title">
              What we work towards
            </h2>
          </div>
          <ul className={`${SPLIT_BODY} grid gap-10 md:grid-cols-3 md:gap-8`}>
            {beliefs.map((belief) => (
              <li className="border-white/20 border-t pt-4" key={belief.title}>
                <h3 className="font-heading font-semibold text-lg tracking-[-0.01em]">
                  {belief.title}
                </h3>
                <p className="mt-2 text-pretty text-[0.95rem] text-white/80 leading-7">
                  {belief.body}
                </p>
              </li>
            ))}
          </ul>
        </AnimatedSection>

        <AnimatedSection aria-labelledby="values-title" className={SPLIT}>
          <div className={SPLIT_HEADING}>
            <h2 className={SMALL_SECTION_TITLE} id="values-title">
              Our values
            </h2>
          </div>
          <ValuesCard className={SPLIT_BODY} />
        </AnimatedSection>
      </div>
    </section>
  );
}
