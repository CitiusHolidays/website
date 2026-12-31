import { AlertCircle, Calendar, Coffee, FileText, Heart, Info, Shield, Signal } from "lucide-react";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import { TrailBlock, TrailFactRows, TrailList } from "./parts";

function SafetyCard({ notes }) {
  if (!notes?.length) {
    return null;
  }
  return (
    <section
      aria-labelledby="trail-safety-title"
      className="mt-12 rounded-[1.75rem] bg-public-night p-7 text-white ring-1 ring-white/8 sm:p-9"
    >
      <h3
        className="flex items-center gap-2.5 font-heading font-semibold text-citius-orange text-lg"
        id="trail-safety-title"
      >
        <AlertCircle aria-hidden="true" className="size-5" />
        Important safety notes
      </h3>
      <TrailList
        className="mt-5 grid gap-x-10 gap-y-3 space-y-0 md:grid-cols-2"
        items={notes}
        tone="night"
      />
    </section>
  );
}

function infoBlocks(info, isAerial) {
  const blocks = [];
  if (info.eligibility?.length) {
    blocks.push({
      content: <TrailList items={info.eligibility} />,
      icon: Heart,
      title: "Eligibility and health",
    });
  }
  if (info.medicalRequirements?.length) {
    blocks.push({
      content: <TrailList items={info.medicalRequirements} />,
      icon: Shield,
      title: "Medical requirements",
    });
  }
  if (info.whatToPack?.length) {
    blocks.push({
      content: <TrailList items={info.whatToPack} />,
      icon: FileText,
      title: "What to pack",
    });
  }
  if (info.bestTime) {
    blocks.push({
      content: <Prose>{info.bestTime}</Prose>,
      icon: Calendar,
      title: "Best time to go",
    });
  }
  if (isAerial && info.borderInfo) {
    blocks.push({
      content: (
        <>
          <Prose>{info.borderInfo.title}</Prose>
          {info.borderInfo.documents ? (
            <p className="mt-2 text-[0.95rem] text-public-muted leading-relaxed">
              {info.borderInfo.documents}
            </p>
          ) : null}
        </>
      ),
      icon: Info,
      title: "Border crossing",
    });
  }
  if (isAerial && info.mealPlan) {
    blocks.push({ content: <Prose>{info.mealPlan}</Prose>, icon: Coffee, title: "Meal plan" });
  }
  if (info.visa) {
    blocks.push({
      content: (
        <TrailFactRows
          rows={[
            { label: "Travel documents", value: info.visa.title },
            { label: "Phone and internet", value: info.visa.connectivity },
          ]}
        />
      ),
      icon: Signal,
      title: "Documents and connectivity",
    });
  }
  return blocks;
}

function Prose({ children }) {
  return <p className="text-[0.95rem] text-public-ink/80 leading-relaxed">{children}</p>;
}

function Registration({ policy }) {
  if (!policy) {
    return null;
  }
  return (
    <section
      aria-labelledby="trail-registration-title"
      className="mt-20 grid gap-12 border-public-ink/12 border-t pt-14 lg:grid-cols-2 lg:gap-16"
    >
      <div>
        <h3
          className="font-heading font-semibold text-2xl text-public-night tracking-[-0.02em] md:text-3xl"
          id="trail-registration-title"
        >
          Registration
        </h3>
        {policy.bookingFormNote ? (
          <p className="mt-4 max-w-[58ch] text-base text-public-muted leading-relaxed">
            {policy.bookingFormNote}
          </p>
        ) : null}
        {policy.registrationSteps?.length ? (
          <ol className="mt-8 space-y-4">
            {policy.registrationSteps.map((step, index) => (
              <li className="grid grid-cols-[2.25rem_1fr] items-start gap-3" key={step}>
                <span
                  aria-hidden="true"
                  className="grid size-8 place-items-center rounded-full bg-[#102a83] font-heading font-semibold text-sm text-white tabular-nums"
                >
                  {index + 1}
                </span>
                <span className="pt-1 text-base text-public-ink/85 leading-relaxed">{step}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {policy.fitnessCertificate ? (
          <div className="mt-10">
            <h4 className="font-heading font-semibold text-lg text-public-night tracking-[-0.01em]">
              Fitness certificate
            </h4>
            <p className="mt-2 max-w-[58ch] text-base text-public-ink/80 leading-relaxed">
              {policy.fitnessCertificate}
            </p>
          </div>
        ) : null}
      </div>

      <div>
        <h3 className="font-heading font-semibold text-2xl text-public-night tracking-[-0.02em] md:text-3xl">
          Cancellation and refunds
        </h3>
        {policy.refundTiers?.length ? (
          <ol className="mt-8 overflow-hidden rounded-2xl bg-public-surface ring-1 ring-public-ink/10">
            {policy.refundTiers.map((tier) => (
              <li
                className="grid gap-1 border-public-ink/10 border-b px-5 py-4 last:border-b-0 sm:grid-cols-[minmax(0,13rem)_1fr] sm:gap-5"
                key={tier.window}
              >
                <span className="font-medium text-public-night">{tier.window}</span>
                <span className="text-public-ink/75">{tier.detail}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {policy.cancellationDisclaimer?.length ? (
          <div className="mt-8 text-[0.95rem]">
            <TrailList items={policy.cancellationDisclaimer} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Eligibility, health, packing, documents, then how to register and the refund terms. */
export default function TrailBeforeYouGo({ trail }) {
  const { info } = trail;
  const policy = trail.registrationAndPolicy;
  if (!(info || policy)) {
    return null;
  }
  const blocks = info ? infoBlocks(info, trail.layoutVariant === "aerial") : [];

  return (
    <section
      aria-labelledby="trail-info-title"
      className="scroll-mt-20 bg-public-paper py-20 lg:py-28"
      id="trail-info"
    >
      <div className={PUBLIC_FRAME}>
        <h2 className={PUBLIC_SECTION_TITLE} id="trail-info-title">
          Before you go
        </h2>
        <SafetyCard notes={info?.safetyNotes} />
        {blocks.length > 0 ? (
          <div className="mt-12 grid gap-x-12 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
            {blocks.map((block) => (
              <TrailBlock icon={block.icon} key={block.title} title={block.title}>
                {block.content}
              </TrailBlock>
            ))}
          </div>
        ) : null}
        <Registration policy={policy} />
      </div>
    </section>
  );
}
