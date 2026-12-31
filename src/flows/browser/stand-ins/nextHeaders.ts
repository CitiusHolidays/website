import { frontTab } from "../app";

/** In place of `next/headers` in a flow: the cookies of the person whose page asks. */
export const cookies = () => {
  const held = frontTab().context_.cookies;
  return Promise.resolve({
    get: (name: string) => (held.has(name) ? { name, value: held.get(name) } : undefined),
    getAll: () => [...held].map(([name, value]) => ({ name, value })),
    has: (name: string) => held.has(name),
    toString: () => [...held].map(([name, value]) => `${name}=${value}`).join("; "),
  });
};
export const headers = () => Promise.resolve(new Headers({ host: "localhost:4300" }));
export const draftMode = () => Promise.resolve({ isEnabled: false });
