import {
  PlainRecordSection,
  type PlainRecordSectionProps,
} from "@/components/portal/record/PlainRecordSection";

/** One section of the Job Card's page. The page's list of sections finds it by its data attribute. */
export function JobCardSection({ id, ...section }: PlainRecordSectionProps & { id: string }) {
  return (
    <div
      className="scroll-mt-[calc(var(--portal-chrome-height)+4rem)] pb-6 outline-none last:pb-0"
      data-job-card-section={section.title}
      id={`job-card-${id}`}
      tabIndex={-1}
    >
      <PlainRecordSection {...section} />
    </div>
  );
}
