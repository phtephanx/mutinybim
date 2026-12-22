/**
 * Jest can't split one file between workers or CI jobs, so a very slow test
 * file can run in parts instead. Beside `slow.test.ts`, add identical files
 * named `slow.part-1-of-4.test.ts` to `slow.part-4-of-4.test.ts`, like those
 * of packages/bim-mcp/__tests__/examples-run.test.ts. Part 1 runs tests 1, 5,
 * 9 and so on, part 2 runs 2, 6, 10. New tests get a part by themselves. To
 * change the number of parts, rename the files and add or remove some.
 *
 * This module is Jest's `filter`. It gets the test files a run selected and
 * drops those that would repeat a test: the whole file when all its parts are
 * there too, otherwise the parts. So `npx jest` runs the parts, and
 * `npx jest path/to/slow.test.ts` runs the whole file.
 */
const PART = /\.part-(\d+)-of-(\d+)(?=\.test\.[jt]sx?$)/;

/** The file whose tests this one runs: itself, unless it's a part. */
const wholeOf = (file) => file.replace(PART, "");

/** Which part a file is, such as 1 of 4, or null. */
function partOf(file) {
  const match = PART.exec(file);
  return match && { number: Number(match[1]), count: Number(match[2]) };
}

/** Whether these files are parts 1 to n of n, each once. */
function complete(files) {
  const parts = files.map(partOf).sort((a, b) => a.number - b.number);
  return parts.every(({ number, count }, i) => number === i + 1 && count === parts.length);
}

function dropRepeats(files) {
  const kept = new Set(files);
  for (const [whole, parts] of Map.groupBy(files.filter(partOf), wholeOf)) {
    if (!kept.has(whole)) continue;
    for (const file of complete(parts) ? [whole] : parts) kept.delete(file);
  }
  return files.filter((file) => kept.has(file));
}

const filter = (files) => ({ filtered: dropRepeats(files) });
// Files that Jest compiles see a CommonJS module only as its default. `default` works for them and for Node.
module.exports = Object.assign(filter, { default: filter, complete, dropRepeats, partOf, wholeOf });
