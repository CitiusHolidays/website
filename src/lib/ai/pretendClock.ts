/** For tests only. */
const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: Lets every promise already resolved run its course.
    await Promise.resolve();
  }
  await new Promise((resolve) => setImmediate(resolve));
};

/** Time that moves only when a test says so. */
export class PretendClock {
  time = 0;
  private alarms: { at: number; ring: () => void }[] = [];
  /** How many waits are still running. */
  get waiting() {
    return this.alarms.length;
  }
  readonly now = () => this.time;
  readonly wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) {
        return;
      }
      const alarm = { at: this.time + ms, ring: resolve };
      this.alarms.push(alarm);
      signal.addEventListener("abort", () => {
        this.alarms = this.alarms.filter((other) => other !== alarm);
      });
    });

  async advance(ms: number) {
    const end = this.time + ms;
    await settle();
    for (;;) {
      const [next] = this.alarms.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
      if (!next) {
        break;
      }
      this.alarms = this.alarms.filter((alarm) => alarm !== next);
      this.time = Math.max(this.time, next.at);
      next.ring();
      // biome-ignore lint/performance/noAwaitInLoops: Alarms ring one after another.
      await settle();
    }
    this.time = end;
  }
}
