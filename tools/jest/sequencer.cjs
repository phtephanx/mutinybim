const path = require("node:path");
const JestSequencer = require("@jest/test-sequencer").default;
const DURATIONS = require("./durations.json");

// Seconds a suite missing from durations.json is counted as: about the mean CI time of the
// suites under 5 s, which the file leaves out. New suites land here until the file is refreshed,
// and since they are placed last, each on the shard with the least time so far, they spread evenly.
const UNMEASURED = 1.4;
// Suites at least this long start first on their shard, so none of them starts near the end.
const LONG = 20;

const relative = (test) => path.relative(test.context.config.rootDir, test.path).split(path.sep).join("/");
const seconds = (test) => DURATIONS[relative(test)] ?? UNMEASURED;
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * CI splits the unit tests by measured time, not by count. Jest's own split
 * hashes paths into equal counts, which left one shard minutes longer than the
 * other and pushed it past the job limit on slower runners.
 *
 * Each suite goes, longest first, to the shard with the least time so far
 * (tools/jest/durations.json: CI seconds per suite, refreshed from green runs
 * on main with `node tools/jest/durations.cjs --from-ci`). Every runner
 * computes the same split from the same list, including filtered runs.
 */
module.exports = class TestSequencer extends JestSequencer {
  shard(tests, options) {
    const { shardIndex, shardCount } = options;
    const load = new Array(shardCount).fill(0);
    const mine = [];
    const suites = tests.map((test) => ({ test, path: relative(test), seconds: seconds(test) }));
    suites.sort((a, b) => b.seconds - a.seconds || byPath(a, b));
    for (const suite of suites) {
      let least = 0;
      for (let i = 1; i < shardCount; i++) if (load[i] < load[least]) least = i;
      load[least] += suite.seconds;
      if (least === shardIndex - 1) mine.push(suite.test);
    }
    return mine;
  }

  // Jest's order (suites that failed last time first), except that long suites start right after those.
  sort(tests) {
    const sorted = super.sort(tests);
    const long = sorted.filter((test) => !this.hasFailed(test) && seconds(test) >= LONG).sort((a, b) => seconds(b) - seconds(a));
    const moved = new Set(long);
    const failed = sorted.filter((test) => this.hasFailed(test));
    return [...failed, ...long, ...sorted.filter((test) => !moved.has(test) && !this.hasFailed(test))];
  }
};
