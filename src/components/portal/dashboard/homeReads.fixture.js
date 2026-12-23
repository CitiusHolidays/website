import { getFunctionName } from "convex/server";

/** The last part of a Convex function's name, such as getHomeTrend. */
export const readName = (reference) => getFunctionName(reference).split(":").at(-1);

/**
 * Stands in for the Convex client. Like the real one, it keeps an old answer, also an error, until
 * a new one arrives. `asked` lists every subscription in the order it was opened.
 */
export function fakeConvex() {
  const answers = new Map();
  const asked = [];
  const watching = new Set();
  const read = (name) => {
    const answer = answers.get(name);
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  };
  return {
    answer: (name, value) => {
      answers.set(name, value);
      for (const watch of [...watching].filter((entry) => entry.name === name)) {
        watch.listener();
      }
    },
    asked,
    client: {
      watchQuery: (reference) => {
        const name = readName(reference);
        return {
          localQueryResult: () => read(name),
          onUpdate: (listener) => {
            const watch = { listener, name };
            asked.push(name);
            watching.add(watch);
            return () => watching.delete(watch);
          },
        };
      },
    },
    read,
    watched: () =>
      [...watching].map(({ name }) => name).sort((one, other) => one.localeCompare(other)),
  };
}
