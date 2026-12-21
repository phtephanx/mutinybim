/** @jest-environment node */
import { watchLoopDelay } from "../src/loop-delay";

afterEach(() => { jest.useRealTimers(); });

it("warns on late ticks without accumulating drift or logging request data", () => {
  jest.useFakeTimers({ doNotFake: ["performance"] });
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  let clock = 0;
  jest.spyOn(performance, "now").mockImplementation(() => clock);
  const timer = watchLoopDelay();
  expect(timer.hasRef()).toBe(false);
  const tick = (elapsed: number) => {
    clock += elapsed;
    jest.advanceTimersByTime(1000);
  };
  tick(1000);
  tick(2999);
  tick(2999);
  expect(warn).not.toHaveBeenCalled();
  tick(6200);
  expect(warn.mock.calls).toEqual([["[mutinybim-web] event loop delayed", {
    delayMs: 5200, elapsedMs: 6200, cpuMs: expect.any(Number),
    rssMiB: expect.any(Number), heapUsedMiB: expect.any(Number),
  }]]);
  tick(1000);
  expect(warn).toHaveBeenCalledTimes(1);
  tick(3000);
  expect(warn).toHaveBeenCalledTimes(2);
  clearInterval(timer);
  tick(8000);
  expect(warn).toHaveBeenCalledTimes(2);
});
