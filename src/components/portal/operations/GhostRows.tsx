const ROWS = ["one", "two", "three", "four", "five", "six"];

/** The quiet lines that hold the place of a list while it loads. */
export const GhostRows = () => ROWS.map((row) => <div className="ops-ghost" key={row} />);
