/**
 * Which orders a random test of two staff runs. The suite takes a fixed few. A long run by hand:
 * `WAY_BACK_FROM=1000 WAY_BACK_ORDERS=700 bunx vitest run --config vitest.convex.config.mts convex/crm/wayBackRandom`
 * takes about a minute.
 */
export const firstOrder = Number(process.env.WAY_BACK_FROM ?? 1);
export const orderCount = Number(process.env.WAY_BACK_ORDERS ?? 60);
