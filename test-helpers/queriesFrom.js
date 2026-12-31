/** `useQueries` for a test that stubs `useQuery`: each read gets the stub's answer, and a thrown one as an Error. */
export const queriesFrom = (read) => (requests) =>
  Object.fromEntries(
    Object.entries(requests).map(([key, { args, query }]) => {
      try {
        return [key, read(query, args)];
      } catch (error) {
        return [key, error];
      }
    })
  );
