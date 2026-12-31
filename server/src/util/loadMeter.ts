import os from 'node:os';

export interface LoadReading {
  ms: number;
  /** CPU this process got meanwhile, on every thread. */
  ownCpuMs: number;
  /** How busy the whole machine was meanwhile, 0-100. */
  machineBusyPct: number;
  freeMemoryMb: number;
}

function cpuTimes(): { busy: number; total: number } {
  let busy = 0;
  let total = 0;
  for (const { times } of os.cpus()) {
    const all = times.user + times.nice + times.sys + times.irq + times.idle;
    total += all;
    busy += all - times.idle;
  }
  return { busy, total };
}

/**
 * What a slow answer has to be read against. How long it took cannot tell a
 * server with too much to do from one the machine gave no time to: the first
 * spends about as much CPU as the clock ran, the second almost none.
 */
export function startLoadMeter(): () => LoadReading {
  const startedAt = performance.now();
  const own = process.cpuUsage();
  const before = cpuTimes();
  return () => {
    const used = process.cpuUsage(own);
    const after = cpuTimes();
    const total = after.total - before.total;
    return {
      ms: Math.round(performance.now() - startedAt),
      ownCpuMs: Math.round((used.user + used.system) / 1_000),
      machineBusyPct: total > 0 ? Math.round(((after.busy - before.busy) / total) * 100) : 0,
      freeMemoryMb: Math.round(os.freemem() / 1_048_576),
    };
  };
}
