import Image from "next/image";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";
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
import Accor from "@/static/partners/accor.webp";
import AirIndia from "@/static/partners/airindia.webp";
import AnaAirlines from "@/static/partners/anaairlines.webp";
import BritishAirways from "@/static/partners/britishairways.webp";
import Cathay from "@/static/partners/cathay.webp";
import Delta from "@/static/partners/delta.webp";
import Emirates from "@/static/partners/emirates.webp";
import EthiopianAirlines from "@/static/partners/ethopianairlines.webp";
import Etihad from "@/static/partners/etihad.webp";
import Hilton from "@/static/partners/hilton.webp";
import Hyatt from "@/static/partners/hyatt.webp";
import Indigo from "@/static/partners/indigo.webp";
import ItcHotels from "@/static/partners/itchotel.webp";
import JapanAirlines from "@/static/partners/japanairlines.webp";
import KenyaAirways from "@/static/partners/kenyaairways.webp";
import Lufthansa from "@/static/partners/lufthansa.webp";
import MalaysiaAirlines from "@/static/partners/malaysianairlines.webp";
import Marriott from "@/static/partners/marriot.webp";
import Oberoi from "@/static/partners/oberoi.webp";
import LotPolish from "@/static/partners/polishairlines.webp";
import QatarAirways from "@/static/partners/qatar.webp";
import Radisson from "@/static/partners/radisson.webp";
import SingaporeAirlines from "@/static/partners/singaporeairlines.webp";
import SriLankan from "@/static/partners/srilankanairlines.webp";
import Taj from "@/static/partners/tajhotel.webp";
import ThaiAirways from "@/static/partners/thaiairways.webp";
import VietJet from "@/static/partners/vietjet.webp";
import VietnamAirlines from "@/static/partners/vietnamairlines.webp";
import LogoTicker from "./LogoTicker";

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

const HOTELS = [
  { name: "Taj", scale: 1.3, src: Taj },
  { name: "Marriott", src: Marriott },
  { name: "ITC Hotels", scale: 1.3, src: ItcHotels },
  { name: "Hyatt", scale: 1.3, src: Hyatt },
  { name: "Oberoi", scale: 1.3, src: Oberoi },
  { name: "Hilton", src: Hilton },
  { name: "Accor", scale: 1.3, src: Accor },
  { name: "Radisson", scale: 2.6, src: Radisson },
];

const AIRLINES = [
  { name: "Air India", scale: 2.2, src: AirIndia },
  { name: "Emirates", scale: 1.4, src: Emirates },
  { name: "Singapore Airlines", scale: 1.6, src: SingaporeAirlines },
  { name: "IndiGo", scale: 1.2, src: Indigo },
  { name: "Qatar Airways", scale: 1.7, src: QatarAirways },
  { name: "Lufthansa", src: Lufthansa },
  { name: "Etihad", scale: 2.4, src: Etihad },
  { name: "British Airways", src: BritishAirways },
  { name: "Thai Airways", src: ThaiAirways },
  { name: "Cathay Pacific", scale: 2.3, src: Cathay },
  { name: "Japan Airlines", src: JapanAirlines },
  { name: "ANA", scale: 1.5, src: AnaAirlines },
  { name: "Malaysia Airlines", src: MalaysiaAirlines },
  { name: "SriLankan Airlines", src: SriLankan },
  { name: "Vietnam Airlines", src: VietnamAirlines },
  { name: "VietJet", scale: 1.8, src: VietJet },
  { name: "Delta", src: Delta },
  { name: "Ethiopian Airlines", scale: 2.4, src: EthiopianAirlines },
  { name: "Kenya Airways", src: KenyaAirways },
  { name: "LOT Polish Airlines", src: LotPolish },
];

// Pixels per second; the companies row runs the other way.
const SPEED = 40;

const TICKERS = [
  { id: "hotels", logos: HOTELS, title: "Hotels", velocity: SPEED },
  { id: "companies", logos: CLIENTS, title: "Companies", velocity: -SPEED },
  { id: "airlines", logos: AIRLINES, title: "Airlines", velocity: SPEED },
];

function Logo({ logo }) {
  return (
    <div className="grid h-20 w-36 place-items-center overflow-hidden rounded-2xl bg-public-surface px-3 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_7%,transparent)] sm:h-24 sm:w-44 lg:w-52 lg:px-6">
      <Image
        alt={logo.name}
        className="h-auto max-h-12 w-auto max-w-full object-contain"
        draggable={false}
        sizes="(min-width: 1024px) 160px, (min-width: 640px) 144px, 120px"
        src={logo.src}
        style={logo.scale ? { scale: logo.scale } : undefined}
      />
    </div>
  );
}

export default function ClientsBoard() {
  return (
    <section aria-labelledby="home-clients-title" className="bg-public-paper py-24 lg:py-32">
      <div className={cn(PUBLIC_FRAME, "grid gap-6 lg:grid-cols-12 lg:items-end")}>
        <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="home-clients-title">
          The hotels, companies and airlines we work with
        </h2>
        <p className="max-w-[32rem] text-pretty text-lg text-public-muted leading-relaxed lg:col-span-5 lg:col-start-8">
          Companies whose conferences, incentive trips and offsites we have planned, and the hotel
          groups and airlines we partner with to run them.
        </p>
      </div>
      <div className={cn(PUBLIC_FRAME, "mt-12 grid gap-10 lg:mt-16 lg:gap-12")}>
        {TICKERS.map((ticker) => (
          <section aria-labelledby={`home-ticker-${ticker.id}`} key={ticker.id}>
            <h3
              className="font-heading font-semibold text-lg tracking-[-0.02em]"
              id={`home-ticker-${ticker.id}`}
            >
              {ticker.title}
            </h3>
            <div className="mt-4">
              <LogoTicker
                items={ticker.logos.map((logo) => <Logo key={logo.name} logo={logo} />)}
                velocity={ticker.velocity}
              />
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
