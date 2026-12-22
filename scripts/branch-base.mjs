// The commit where your branch left permitzip/mutinybim's main, for local
// checks. In a fork, origin/main is the fork's own copy and is often behind.
import { execFileSync } from "node:child_process";

const REPO = "permitzip/mutinybim";
// Any host name, because SSH aliases are common. A folder on disk is someone's copy.
const REPO_URL = /^(?:(?:https?|ssh|git):\/\/[^/]+\/|(?!file:)[^/:]{2,}:\/?)permitzip\/mutinybim(?:\.git)?\/?$/i;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
function attempt(...args) {
  try {
    return git(...args);
  } catch {
    return "";
  }
}

/** The remote-tracking main of whichever remote is the main repository. */
function mainRepository() {
  const remotes = git("remote", "-v").split("\n").map(line => /^(\S+)\t(\S+) \(fetch\)/.exec(line)).filter(match => match && REPO_URL.test(match[2])).map(match => match[1]);
  if (!remotes.length) {
    const name = git("remote").split("\n").includes("upstream") ? "mutinybim" : "upstream";
    throw new Error(`No remote points at ${REPO}, so there is no reliable main to compare with. A fork's main can be behind. Run:
  git remote add ${name} https://github.com/${REPO}.git
  git fetch ${name}`);
  }
  // A contributor can have both an SSH and an HTTPS remote for this repository.
  // Select by history, not alphabetic remote order or a commit's timestamp.
  const refs = remotes.flatMap(name => {
    const tip = attempt("rev-parse", "--verify", "--quiet", `refs/remotes/${name}/main`);
    return tip ? [{ name, tip }] : [];
  });
  if (!refs.length) throw new Error(`${remotes[0]}/main is missing. Run ${fetchMain(remotes[0])}`);
  const newest = refs.find(({ tip }) => refs.every(other =>
    other.tip === tip || attempt("merge-base", other.tip, tip) === other.tip));
  if (!newest) throw new Error(`Copies of ${REPO} main disagree. Refresh them with: ${refs.map(r => fetchMain(r.name)).join(" and ")}`);
  return newest.name;
}

// Names both sides because a single-branch clone doesn't update main otherwise.
const fetchMain = remote => `git fetch ${remote} +main:refs/remotes/${remote}/main`;

/** Finds and prints the base. Throws with the command to run when it can't be trusted. Never fetches. */
export function branchBase(given) {
  const remote = given === undefined ? mainRepository() : undefined;
  const name = given ?? `${remote}/main`;
  const ref = given ?? `refs/remotes/${name}`;
  const base = attempt("merge-base", "--", ref, "HEAD");
  if (!base) {
    if (!remote) throw new Error(`Cannot compare HEAD with ${given}. Fetch the base and its history or pass another ref.`);
    if (attempt("rev-parse", "--is-shallow-repository") !== "true") throw new Error(`HEAD and ${name} share no history.`);
    const steps = [...new Set(["origin", remote])].map(source => `git fetch --unshallow ${source}`);
    throw new Error(`This clone is shallow, so the commit your branch shares with ${name} is missing. Run ${steps.join(". If that isn't enough, run ")}`);
  }
  if (remote) {
    const commits = (...range) => git("log", "--no-show-signature", "--format=%h%x09%ce%x09%s", ...range).split("\n");
    // GitHub lands every commit on main. The title ends with the PR number, except for private security fixes.
    const onMain = line => /\tnoreply@github\.com\t.*(#\d+\)|Merge commit from fork)$/.test(line);
    const describe = line => line.replace(/\t.*?\t(.*)/, ' "$1"');
    const [shared] = commits("-1", base);
    // origin/main keeps the fork's commits after origin's URL changes, until the next fetch.
    if (!onMain(shared)) throw new Error(`Your copy of ${name} has ${describe(shared)}, which isn't a merged pull request. It may be left over from a fork. Run ${fetchMain(remote)}`);
    const newer = commits(`${ref}..HEAD`).find(onMain);
    if (newer) {
      throw new Error(`Your copy of ${name} is out of date. Your branch has ${describe(newer)}, which ${name} doesn't. Run ${fetchMain(remote)}
If this stays after fetching, that commit isn't on main and you need to pass the base yourself.`);
    }
  }
  console.log(`Comparing with ${name} at merge base ${git("log", "-1", "--no-show-signature", "--format=%h (%cs)", base)}.`);
  return base;
}
