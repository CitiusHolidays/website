/** In place of `convex/nextjs` in a flow: a route handler's call goes to the backend in memory. */
// biome-ignore lint/performance/noBarrelFile: it stands in for a whole package.
export {
  fetchAuthAction as fetchAction,
  fetchAuthMutation as fetchMutation,
  fetchAuthQuery as fetchQuery,
} from "./authServer";
