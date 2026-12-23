import { lateCode } from "@/lib/portal/lateCode";

/** What a Job Card shows once its facts are here. The page asks for those itself, before this comes. */
export const jobCardPageCode = lateCode(() =>
  import("./JobCardDocument").then((module) => module.default)
);
