// Both lint checks use these counts in arithmetic. A nonnumeric count can
// turn the total into NaN, hiding new findings even in unrelated files.
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function parseSuppressionCounts(file, text) {
  const counts = JSON.parse(text);
  if (!record(counts)) throw Error(`${file}: expected a map of files to rules.`);
  for (const [path, rules] of Object.entries(counts)) {
    if (!record(rules)) throw Error(`${file}: ${path} must list its rules.`);
    for (const [rule, entry] of Object.entries(rules)) {
      if (!record(entry) || !Number.isSafeInteger(entry.count) || entry.count < 0) {
        throw Error(`${file}: ${path} needs a nonnegative integer count for ${rule}.`);
      }
    }
  }
  return counts;
}
