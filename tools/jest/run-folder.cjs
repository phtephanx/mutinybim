const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// A global, not the environment variable: a Jest started by a test inherits the variable and would remove its parent's folder.
const CURRENT = Symbol.for("mutinybim.jest-run-folder");

const remove = () => {
  if (globalThis[CURRENT]) fs.rmSync(globalThis[CURRENT], { recursive: true, force: true });
};

/**
 * Jest's globalSetup: a new, empty folder for this run, where its test files
 * share what is slow to build (shared-showcase.js). Watch mode calls this
 * before every rerun, so nothing outlives the code that made it. The folder
 * goes when Jest exits, Ctrl+C included.
 */
module.exports = () => {
  if (globalThis[CURRENT]) remove();
  else {
    process.once("exit", remove);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      process.once(signal, () => {
        remove();
        process.kill(process.pid, signal); // the listener is gone, so this ends Jest the usual way
      });
    }
  }
  globalThis[CURRENT] = fs.mkdtempSync(path.join(os.tmpdir(), "mutinybim-jest-"));
  process.env.MUTINYBIM_JEST_RUN_FOLDER = globalThis[CURRENT]; // workers start after this and inherit it
};
