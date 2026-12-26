import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type Profile = NonNullable<
  FunctionReturnType<typeof api.crm.externalTourManagerProfiles.get>
>;
