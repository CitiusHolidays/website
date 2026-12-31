import type { PortalJobCardOption } from "./portalViewTypes";

export function jobCardFilterOptions(jobCards: PortalJobCardOption[] | undefined) {
  return [
    { label: "All job cards", value: "" },
    ...(jobCards || []).map((job) => ({
      label: job.jobCode,
      value: String(job.id),
    })),
  ];
}
