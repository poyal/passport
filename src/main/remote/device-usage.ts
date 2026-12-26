import { cpus, freemem, totalmem } from "node:os";
import type { DeviceUsage } from "../../shared/remote";

function readUsage() {
  let idle = 0;
  let total = 0;
  const cores = cpus();
  for (const { times: t } of cores) {
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return {
    cores: cores.length,
    idle,
    total,
    free: freemem(),
    memory: totalmem(),
  };
}

// One sampler for all incoming Orbit windows. Only the percentages cross
// the link. No process list, hardware identifiers or per-terminal polling.
export class DeviceUsageMonitor {
  private listeners = new Set<(usage: DeviceUsage) => void>();
  private timer?: NodeJS.Timeout;
  private previous?: ReturnType<typeof readUsage>;
  constructor(private read = readUsage) {}

  subscribe(listener: (usage: DeviceUsage) => void) {
    this.listeners.add(listener);
    if (!this.timer) {
      this.sample();
      this.timer = setInterval(() => this.sample(), 3000);
      this.timer.unref();
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearInterval(this.timer);
        this.timer = undefined;
        this.previous = undefined;
      }
    };
  }

  private sample() {
    const last = this.previous;
    let next;
    try {
      next = this.read();
    } catch {
      this.previous = undefined;
      return;
    }
    this.previous = next;
    if (!last || !next.cores || next.cores !== last.cores) return;
    const elapsed = next.total - last.total;
    const idle = next.idle - last.idle;
    if (
      elapsed <= 0 ||
      idle < 0 ||
      idle > elapsed ||
      next.memory <= 0 ||
      next.free < 0 ||
      next.free > next.memory
    )
      return;
    const usage = {
      cpu: Math.round(100 * (1 - idle / elapsed)),
      memory: Math.round(100 * (1 - next.free / next.memory)),
    };
    for (const listener of this.listeners) listener(usage);
  }
}
