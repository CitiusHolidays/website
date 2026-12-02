import Image from "next/image";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import Acer from "@/static/clients/acer.webp";
import Adani from "@/static/clients/adani.webp";
import Aditya from "@/static/clients/aditya.webp";
import Allegis from "@/static/clients/allegis.webp";
import Ambuja from "@/static/clients/ambuja.webp";
import Berger from "@/static/clients/berger.webp";
import CooperVision from "@/static/clients/coopervision.webp";
import GEHealthcare from "@/static/clients/gehealthcare.webp";
import Godrej from "@/static/clients/godrej.webp";
import Gunnebo from "@/static/clients/gunnebo.webp";
import HDFCBank from "@/static/clients/hdfc.webp";
import Hiranandani from "@/static/clients/hiranandani.webp";
import Iffco from "@/static/clients/iffco.webp";
import Linen from "@/static/clients/linenclub.webp";
import Manking from "@/static/clients/manking.webp";
import Merck from "@/static/clients/merck.webp";
import Philips from "@/static/clients/philips.webp";
import SBIGeneral from "@/static/clients/sbigeneral.webp";
import Sequent from "@/static/clients/sequent.webp";
import Signify from "@/static/clients/signify.webp";
import Tineta from "@/static/clients/tineta.webp";
import Titan from "@/static/clients/titan.webp";
import Volvo from "@/static/clients/volvo.webp";
import Wockhardt from "@/static/clients/wockhardt.webp";
import YesBank from "@/static/clients/yesbank.webp";

// Several logo files sit inside wide empty margins; scale brings their marks to a similar size.
const CLIENTS = [
  { name: "Philips", src: Philips },
  { name: "HDFC Bank", src: HDFCBank },
  { name: "Godrej", src: Godrej },
  { name: "Titan", src: Titan },
  { name: "Volvo", src: Volvo },
  { name: "Adani", scale: 1.3, src: Adani },
  { name: "Aditya Birla", src: Aditya },
  { name: "GE Healthcare", scale: 1.5, src: GEHealthcare },
  { name: "Merck", scale: 2, src: Merck },
  { name: "Acer", src: Acer },
  { name: "Yes Bank", src: YesBank },
  { name: "SBI General", scale: 2.4, src: SBIGeneral },
  { name: "Signify", scale: 2.4, src: Signify },
  { name: "Berger", src: Berger },
  { name: "Ambuja", src: Ambuja },
  { name: "Hiranandani", src: Hiranandani },
  { name: "Iffco", src: Iffco },
  { name: "Wockhardt", scale: 2.6, src: Wockhardt },
  { name: "Cooper Vision", src: CooperVision },
  { name: "Allegis", src: Allegis },
  { name: "Gunnebo", scale: 2.4, src: Gunnebo },
  { name: "Linen Club", src: Linen },
  { name: "Manking", scale: 1.5, src: Manking },
  { name: "Sequent", src: Sequent },
  { name: "Tineta", src: Tineta },
];

export default function ClientsBoard() {
  return (
    <section aria-labelledby="home-clients-title" className="bg-public-paper py-24 lg:py-32">
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="home-clients-title">
            Companies that send their teams with us
          </h2>
          <p className="max-w-[32rem] text-pretty text-lg text-public-muted leading-relaxed lg:col-span-5 lg:col-start-8">
            A few of the companies whose conferences, incentive trips and offsites we have planned.
          </p>
        </div>
        <ul className="mt-12 grid grid-cols-3 gap-2 sm:grid-cols-5 sm:gap-3 lg:mt-16">
          {CLIENTS.map((client) => (
            <li
              className="grid h-20 place-items-center overflow-hidden rounded-2xl bg-public-surface px-3 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_7%,transparent)] max-sm:last:hidden sm:h-24 lg:h-28 lg:px-6"
              key={client.name}
            >
              <Image
                alt={client.name}
                className="h-auto max-h-12 w-auto max-w-full object-contain lg:max-h-14"
                sizes="(min-width: 1024px) 180px, (min-width: 640px) 16vw, 28vw"
                src={client.src}
                style={client.scale ? { scale: client.scale } : undefined}
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
