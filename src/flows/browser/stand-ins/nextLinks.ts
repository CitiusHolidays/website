import type { Anything } from "../anything";
/** In place of what fetches a link's page ahead in a flow: every page is on this computer already. */
export const IDLE_LINK_STATUS = { pending: false };
export const PENDING_LINK_STATUS = { pending: true };
const nothing = () => undefined;
const no = () => false;
export const getLinkForCurrentNavigation = () => null;
export const mountFormInstance = nothing;
export const mountLinkInstance = (
  _element: Element,
  _href: string,
  _router: Anything,
  _stage: number,
  _isPrefetched: boolean,
  setOptimisticLinkStatus: (status: { pending: boolean }) => void
) => ({ setOptimisticLinkStatus });
export const onLinkVisibilityChanged = nothing;
export const onNavigationIntent = nothing;
export const pingVisibleLinks = nothing;
export const setLinkForCurrentNavigation = nothing;
export const unmountLinkForCurrentNavigation = no;
export const unmountPrefetchableInstance = nothing;
