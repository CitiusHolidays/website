import { JobCardSection } from "./JobCardSection";
import { formatFileSize, type JobCardPayload } from "./jobCardPageModel";

type JobCardFile = JobCardPayload["commercialFiles"][number];

function fileRoute(file: JobCardFile) {
  return file.fileKind === "proposalDoc"
    ? `/api/portal/files/proposal-finalized/${encodeURIComponent(file.sourceId)}`
    : `/api/portal/files/${file.sourceType}/${encodeURIComponent(file.attachmentId)}`;
}

export function JobCardDocuments({ files }: { files: readonly JobCardFile[] }) {
  if (files.length === 0) {
    return null;
  }
  return (
    <JobCardSection id="documents" title="Documents">
      <ul className="divide-y divide-brand-border">
        {files.map((file) => (
          <li key={`${file.sourceType}:${file.attachmentId}`}>
            <a
              className="portal-record-row py-2 max-sm:flex-col max-sm:items-start max-sm:gap-0.5"
              href={fileRoute(file)}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span className="min-w-0 max-w-full truncate font-medium text-citius-blue">
                {file.fileName}
              </span>
              <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted">
                {file.sourceLabel}
                {file.fileKind === "proposalDoc" ? " · Proposal document" : ""} ·{" "}
                {formatFileSize(file.fileSize)}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </JobCardSection>
  );
}
