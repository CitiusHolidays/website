import { fromAny } from "@total-typescript/shoehorn";
import type { Anything } from "./anything";
import { followAddress } from "./app";
import { type FlowTab, ORIGIN } from "./tab";

interface Entry {
  key: string;
  /** The full load that made it: going to another load's entry loads that page again. */
  load: number;
  state: Anything;
  url: string;
}

let nextKey = 1;

const newKey = () => {
  nextKey += 1;
  return `entry-${nextKey}`;
};

interface Traversal {
  entry: Entry;
  index: number;
}

/** The addresses of one tab, with Back, Forward and the page's own pushState, as a browser keeps them. */
export class FlowHistory {
  private entries: Entry[] = [];
  private index = -1;
  private load = 0;
  private readonly tab: FlowTab;

  constructor(tab: FlowTab) {
    this.tab = tab;
  }

  get length() {
    return this.entries.length;
  }
  get position() {
    return this.index;
  }
  get entry(): Entry | undefined {
    return this.entries[this.index];
  }
  get href() {
    return this.entry?.url ?? "about:blank";
  }

  private put(entry: Entry) {
    this.entries = [...this.entries.slice(0, this.index + 1), entry];
    this.index += 1;
  }

  /** An address the person typed, or a link that loads a whole page. */
  enter(url: string) {
    this.load += 1;
    const entry = { key: newKey(), load: this.load, state: null, url };
    if (this.entry?.url === url) {
      this.entries[this.index] = entry;
    } else {
      this.put(entry);
    }
  }
  renew() {
    this.load += 1;
    const { entry } = this;
    if (entry) {
      entry.load = this.load;
    }
  }
  push(state: Anything, url?: string | URL | null) {
    this.put({ key: newKey(), load: this.load, state, url: this.resolve(url) });
    this.showAddress();
  }
  replace(state: Anything, url?: string | URL | null) {
    const { entry } = this;
    if (entry) {
      Object.assign(entry, { state, url: this.resolve(url) });
      this.showAddress();
    }
  }
  private resolve(url?: string | URL | null) {
    const next = new URL(url ?? this.href, this.href);
    if (next.origin !== ORIGIN) {
      throw new Error(`The page may not show the address ${next.href} as its own`);
    }
    return next.href;
  }
  showAddress() {
    // SAFETY: the window of a flow is happy-dom's, which has this one way to set its address.
    fromAny<{ happyDOM: { setURL: (url: string) => void } }, unknown>(window).happyDOM.setURL(
      this.href
    );
  }

  indexOf(key: string) {
    return this.entries.findIndex((entry) => entry.key === key);
  }

  /** Back and Forward. The page can refuse, as Chrome lets it, and hears where it came to. */
  async go(by: number) {
    const target = this.index + by;
    const entry = this.entries[target];
    if (!entry) {
      return;
    }
    const isSamePage = entry.load === this.load;
    if (!navigationSays({ entry, index: target }, isSamePage)) {
      return;
    }
    const from = this.index;
    this.index = target;
    if (!isSamePage) {
      this.renew();
      await this.tab.load();
      return;
    }
    this.showAddress();
    changedEntry(from);
    window.dispatchEvent(new window.PopStateEvent("popstate", { state: entry.state }));
  }
}

let navigation = new EventTarget();
let shown: FlowTab | null = null;

function navigationSays({ entry, index }: Traversal, isSamePage: boolean) {
  const event = Object.assign(new Event("navigate", { cancelable: isSamePage }), {
    destination: { index, key: entry.key, url: entry.url },
    navigationType: "traverse",
  });
  return navigation.dispatchEvent(event);
}

function changedEntry(from: number) {
  navigation.dispatchEvent(
    Object.assign(new Event("currententrychange"), {
      from: { index: from },
      navigationType: "traverse",
    })
  );
}

/** Puts this tab's addresses behind `window.history` and `window.navigation`. */
export function installNavigation(tab: FlowTab) {
  if (shown !== tab) {
    navigation = new EventTarget();
    shown = tab;
  }
  const { history } = tab;
  const go = (by: number) => {
    setTimeout(() => history.go(by), 0);
  };
  const pageHistory = {
    back: () => go(-1),
    forward: () => go(1),
    go,
    get length() {
      return history.length;
    },
    pushState: (state: Anything, _title: string, url?: string | URL | null) => {
      history.push(state, url);
      followAddress();
    },
    replaceState: (state: Anything, _title: string, url?: string | URL | null) => {
      history.replace(state, url);
      followAddress();
    },
    scrollRestoration: "auto",
    get state() {
      return history.entry?.state ?? null;
    },
  };
  const pageNavigation = Object.defineProperties(navigation, {
    currentEntry: {
      configurable: true,
      get: () => ({ index: history.position, key: history.entry?.key, url: history.href }),
    },
    traverseTo: {
      configurable: true,
      value: (key: string) => go(history.indexOf(key) - history.position),
    },
  });
  const address = () => new URL(history.href);
  const part = (
    name: "hash" | "host" | "hostname" | "origin" | "pathname" | "port" | "protocol" | "search"
  ) => ({
    enumerable: true,
    get: () => address()[name],
  });
  const load = (url: string | URL) => {
    const to = new URL(url, history.href);
    setTimeout(() => tab.openAddress(to), 0);
  };
  const pageLocation = Object.defineProperties(
    {},
    {
      assign: { value: load },
      hash: part("hash"),
      host: part("host"),
      hostname: part("hostname"),
      href: { enumerable: true, get: () => history.href, set: load },
      origin: part("origin"),
      pathname: part("pathname"),
      port: part("port"),
      protocol: part("protocol"),
      reload: { value: () => load(history.href) },
      replace: { value: load },
      search: part("search"),
      toString: { value: () => history.href },
    }
  );
  for (const place of [globalThis, window]) {
    Object.defineProperty(place, "location", { configurable: true, value: pageLocation });
    Object.defineProperty(place, "history", { configurable: true, value: pageHistory });
    Object.defineProperty(place, "navigation", { configurable: true, value: pageNavigation });
  }
}
