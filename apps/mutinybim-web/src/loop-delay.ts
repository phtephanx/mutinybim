const PERIOD_MS = 1000;
const WARN_LATE_MS = 2000;

/**
 * A delayed callback can explain why even a cheap health check timed out.
 * Measure each interval independently on a monotonic clock. CPU is cumulative
 * across the web process's threads, not a single request or a child process.
 */
export function watchLoopDelay(): NodeJS.Timeout {
  let last = performance.now();
  let cpu = process.cpuUsage();
  return setInterval(() => {
    const now = performance.now();
    const elapsed = now - last;
    last = now;
    const usage = process.cpuUsage();
    const cpuMicros = usage.user + usage.system - cpu.user - cpu.system;
    cpu = usage;
    if (elapsed < PERIOD_MS + WARN_LATE_MS) return;
    const { rss, heapUsed } = process.memoryUsage();
    console.warn("[mutinybim-web] event loop delayed", {
      delayMs: Math.round(elapsed - PERIOD_MS),
      elapsedMs: Math.round(elapsed),
      cpuMs: Math.round(cpuMicros / 1000),
      rssMiB: Math.round(rss / 1024 ** 2),
      heapUsedMiB: Math.round(heapUsed / 1024 ** 2),
    });
  }, PERIOD_MS).unref();
}
