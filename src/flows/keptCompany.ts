import { type Company, openCompany } from "@convex/everyFunction/company.fixture";
import { currentMoment, setMoment } from "@convex/everyFunction/moment.fixture";
import { insideOf, keepDatabases } from "./browser/keptDatabase";

/**
 * A company that is made once for all walks of this process, and given to each as it was made. So a walk
 * may change what it likes, and its answer does not depend on which ones came before it here.
 */
export function kept<Made extends Pick<Company, "t">>(make: () => Promise<Made>) {
  const begin = async () => {
    const company = await make();
    const { components, scheduler, transactionManager } = await insideOf(company.t);
    const databases = Object.values(components).map(({ db }) => db);
    const putBack = keepDatabases(databases);
    const { _lastCommitTs } = transactionManager;
    const moment = currentMoment();
    return () => {
      if (scheduler.anyFunctionsRunning()) {
        throw new Error("The last walk left a scheduled function running in this company");
      }
      putBack();
      for (const db of databases) {
        // No walk is under way, so nobody reads on in a query of the last one.
        db._queryResults = {};
      }
      Object.assign(transactionManager, { _lastCommitTs });
      setMoment(moment);
      return company;
    };
  };
  let asItWas: ReturnType<typeof begin> | undefined;
  return async () => {
    asItWas ??= begin();
    const again = await asItWas;
    return again();
  };
}

/** The made-up company of the office, which goes on working once it is made. */
export const usualCompany = kept(async () => {
  const company = await openCompany();
  company.goOn();
  return company;
});
