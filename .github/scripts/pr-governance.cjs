// Pure pull-request governance, triage, WIP cap, stale sweep, and digest helpers.
// Used by .github/workflows/pr-triage.yml and .github/workflows/pr-digest-and-stale.yml.
// Keep this module free of network I/O so every rule is fast and deterministic under Jest.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DAY_MS = 24 * 60 * 60 * 1000;
const STATUS_LABELS = Object.freeze([
  "needs-review",
  "changes-requested",
  "ready-to-merge",
  "wip-limit",
]);

const WIP_MARKER = "<!-- mutinybim:wip-limit -->";
const STALE_MARKER = "<!-- mutinybim:stale-pr -->";
const DIGEST_MARKER = "<!-- mutinybim:pr-digest -->";

function normalizeLogin(login) {
  return String(login || "").trim().toLowerCase();
}

function defaultConfigPath() {
  return path.join(__dirname, "..", "pr-governance.json");
}

function validateCaps(limits, field) {
  for (const key of ["maxReadyOpenPrs", "maxDraftOpenPrs", "maxTotalOpenPrs"]) {
    if (!Number.isInteger(limits?.[key]) || limits[key] < 1) {
      throw new Error(`pr-governance.${field}.${key} must be a positive integer`);
    }
  }
}

function validateConfig(cfg) {
  if (!cfg || typeof cfg !== "object") {
    throw new Error("pr-governance config must be an object");
  }
  for (const key of ["maintainers", "bots"]) {
    if (!Array.isArray(cfg[key])) {
      throw new Error(`pr-governance.${key} must be an array`);
    }
  }
  if (!cfg.reviewers || !Array.isArray(cfg.reviewers.trusted) || !Array.isArray(cfg.reviewers.defaultReviewers)) {
    throw new Error("pr-governance.reviewers must include trusted and defaultReviewers arrays");
  }
  validateCaps(cfg.limits, "limits");
  const extended = cfg.limits.extended;
  if (extended !== undefined) {
    if (
      !Array.isArray(extended?.logins) ||
      extended.logins.some((login) => typeof login !== "string" || !normalizeLogin(login))
    ) {
      throw new Error("pr-governance.limits.extended.logins must be an array of nonempty logins");
    }
    validateCaps(extended, "limits.extended");
  }
  if (cfg.limits && cfg.limits.grandfatherDraftsBefore != null) {
    const raw = cfg.limits.grandfatherDraftsBefore;
    if (typeof raw !== "string" || !Number.isFinite(Date.parse(raw))) {
      throw new Error("pr-governance.limits.grandfatherDraftsBefore must be a valid ISO timestamp");
    }
  }
  for (const key of ["draftNudgeDays", "draftCloseGraceDays", "readyNudgeDays", "readyCloseGraceDays"]) {
    const val = cfg.stale && cfg.stale[key];
    if (!Number.isInteger(val) || val < 1) {
      throw new Error(`pr-governance.stale.${key} must be a positive integer`);
    }
  }
  if (!Array.isArray(cfg.areaRules)) {
    throw new Error("pr-governance.areaRules must be an array");
  }
  for (const rule of cfg.areaRules) {
    if (!rule || !Array.isArray(rule.prefixes) || !Array.isArray(rule.labels)) {
      throw new Error("Each areaRule must define prefixes[] and labels[]");
    }
  }
  return cfg;
}

function loadGovernanceConfig(configPath = defaultConfigPath()) {
  const raw = fs.readFileSync(configPath, "utf8");
  return validateConfig(JSON.parse(raw));
}

function isMaintainer(login, config) {
  const norm = normalizeLogin(login);
  return config.maintainers.some((m) => normalizeLogin(m) === norm);
}

function isBot(login, config) {
  const norm = normalizeLogin(login);
  if (!norm) return false;
  if (norm.endsWith("[bot]")) return true;
  return config.bots.some((b) => normalizeLogin(b) === norm);
}

function isEligibleReviewer(actor, config) {
  const login = typeof actor === "string" ? actor : actor && actor.login;
  const association =
    typeof actor === "object" && actor && actor.author_association
      ? String(actor.author_association).toUpperCase()
      : "";
  const norm = normalizeLogin(login);
  if (!norm) return false;

  if (
    isMaintainer(norm, config) ||
    (config.reviewers.trusted || []).some((r) => normalizeLogin(r) === norm)
  ) {
    return true;
  }

  const allowedAssoc = (config.reviewers.allowCollaboratorAssociations || []).map((a) =>
    String(a).toUpperCase()
  );
  return Boolean(association && allowedAssoc.includes(association));
}

/**
 * Match touched file paths against areaRules.
 * @param {string[]} changedFiles
 * @param {object} config
 * @returns {{ labels: string[], reviewers: string[], teamReviewers: string[], skipDefaultReviewers: boolean }}
 */
function matchAreaRules(changedFiles, config) {
  const labels = new Set();
  const reviewers = new Set();
  const teamReviewers = new Set();
  let skipDefaultReviewers = false;

  for (const rawFile of changedFiles || []) {
    const file = String(rawFile || "").replace(/^\/+/, "");
    if (!file) continue;
    for (const rule of config.areaRules) {
      const matched = rule.prefixes.some((prefix) =>
        prefix.endsWith("/") || prefix.endsWith("-")
          ? file.startsWith(prefix)
          : file === prefix || file.startsWith(prefix + "/")
      );
      if (!matched) continue;
      for (const lbl of rule.labels) labels.add(lbl);
      for (const rev of rule.reviewers || []) reviewers.add(rev);
      for (const team of rule.teamReviewers || []) teamReviewers.add(team);
      if (rule.skipDefaultReviewers) skipDefaultReviewers = true;
    }
  }

  return {
    labels: [...labels],
    reviewers: [...reviewers],
    teamReviewers: [...teamReviewers],
    skipDefaultReviewers,
  };
}

/**
 * Choose which reviewers (individuals and/or org teams) to auto-request on a PR.
 * Never requests the author, drafts, WIP-capped PRs, or people already requested/reviewed.
 * Supports deterministic round-robin across a pool when `prNumber` is provided.
 */
function selectReviewers({
  author,
  changedFiles,
  isDraft,
  overWipLimit,
  prNumber = 0,
  existingRequested = [],
  existingTeamRequested = [],
  existingReviewedBy = [],
  config,
}) {
  if (isDraft || overWipLimit) return { reviewers: [], teamReviewers: [] };

  const authorNorm = normalizeLogin(author);
  const already = new Set(
    [...existingRequested, ...existingReviewedBy].map(normalizeLogin)
  );
  const alreadyTeams = new Set(existingTeamRequested.map(normalizeLogin));
  const matched = matchAreaRules(changedFiles, config);

  const rawCandidates = [];
  for (const rev of matched.reviewers) rawCandidates.push(rev);
  if (!matched.skipDefaultReviewers) {
    for (const rev of config.reviewers.defaultReviewers || []) rawCandidates.push(rev);
  }

  const deduped = [];
  const seen = new Set();
  for (const rev of rawCandidates) {
    const norm = normalizeLogin(rev);
    if (!norm || norm === authorNorm || already.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push(rev);
  }

  let ordered = deduped;
  if (
    config.reviewers.rotation === "round_robin" &&
    deduped.length > 1 &&
    Number.isInteger(prNumber) &&
    prNumber > 0
  ) {
    const start = prNumber % deduped.length;
    ordered = [...deduped.slice(start), ...deduped.slice(0, start)];
  }

  const maxCount = Math.max(1, Number(config.reviewers.maxAutoRequestedPerPr) || 2);
  const picked = ordered.slice(0, maxCount);

  const rawTeams = [...matched.teamReviewers];
  if (!matched.skipDefaultReviewers) {
    for (const t of config.reviewers.defaultTeamReviewers || []) rawTeams.push(t);
  }
  const pickedTeams = [];
  const seenTeams = new Set();
  for (const team of rawTeams) {
    const norm = normalizeLogin(team);
    if (!norm || alreadyTeams.has(norm) || seenTeams.has(norm)) continue;
    seenTeams.add(norm);
    pickedTeams.push(team);
  }

  return { reviewers: picked, teamReviewers: pickedTeams };
}

function isGrandfatheredDraft(pr, limits) {
  if (!pr || !pr.draft || !limits || !limits.grandfatherDraftsBefore) return false;
  const cutoffMs = Date.parse(limits.grandfatherDraftsBefore);
  const createdMs = Date.parse(pr.created_at || "");
  return Number.isFinite(cutoffMs) && Number.isFinite(createdMs) && createdMs < cutoffMs;
}

// The Founding Contributors roster is independent of reviewer and maintainer permissions.
function isFoundingContributor(author, config) {
  const login = normalizeLogin(author);
  return config.limits.extended?.logins.some((name) => normalizeLogin(name) === login) ?? false;
}

/**
 * Evaluate per-contributor open PR WIP caps (ready, draft, and total).
 * `openPrsByAuthor` may or may not already contain `currentPrNumber`; we normalize cleanly.
 * Draft PRs created before `limits.grandfatherDraftsBefore` (if set) do not count against
 * the cap while an existing backlog is drained, whereas every ready PR and every post-cutoff
 * PR counts strictly.
 */
function evaluateWipLimits({
  author,
  isDraft,
  currentPrNumber,
  openPrsByAuthor = [],
  config,
}) {
  const limits = isFoundingContributor(author, config) ? config.limits.extended : config.limits;
  if (isMaintainer(author, config) || isBot(author, config)) {
    return {
      exempt: true,
      overLimit: false,
      reasons: [],
      counts: { ready: 0, draft: 0, total: 0 },
      grandfatheredDrafts: 0,
      limits,
    };
  }

  // Use the event's draft state but keep the current PR's creation date for the cutoff.
  const current = { draft: isDraft };
  let ready = 0;
  let draft = 0;
  let grandfatheredDrafts = 0;
  function count(pr) {
    if (isGrandfatheredDraft(pr, config.limits)) {
      grandfatheredDrafts += 1;
    } else if (pr.draft) {
      draft += 1;
    } else {
      ready += 1;
    }
  }
  for (const pr of openPrsByAuthor || []) {
    if (!pr || pr.state === "closed") continue;
    if (pr.number === currentPrNumber) current.created_at = pr.created_at;
    else count(pr);
  }
  count(current);
  const total = ready + draft;

  const reasons = [];
  if (isDraft && draft > limits.maxDraftOpenPrs) {
    reasons.push(`draft PRs: ${draft} open (limit ${limits.maxDraftOpenPrs})`);
  }
  if (!isDraft && ready > limits.maxReadyOpenPrs) {
    reasons.push(`ready-for-review PRs: ${ready} open (limit ${limits.maxReadyOpenPrs})`);
  }
  if (total > limits.maxTotalOpenPrs) {
    reasons.push(`total open PRs: ${total} open (limit ${limits.maxTotalOpenPrs})`);
  }

  return {
    exempt: false,
    overLimit: reasons.length > 0,
    reasons,
    counts: { ready, draft, total },
    grandfatheredDrafts,
    limits,
  };
}

function buildWipLimitComment({ author, evaluation, closed }) {
  const { counts, limits, reasons } = evaluation;
  const header = closed
    ? `@${author} thanks for working on MutinyBIM! We closed this new pull request automatically because your account is currently above the open pull request limit:`
    : `@${author} thanks for working on MutinyBIM! Reviewer routing is paused on this pull request because your account is currently above the open pull request limit:`;

  const lines = [
    WIP_MARKER,
    header,
    "",
    `- **Current open PRs:** ${counts.ready} ready, ${counts.draft} draft (${counts.total} total)`,
    `- **Per-contributor limits:** max **${limits.maxReadyOpenPrs}** ready, **${limits.maxDraftOpenPrs}** draft, **${limits.maxTotalOpenPrs}** total`,
    `- **Exceeded:** ${reasons.join("; ")}`,
    "",
    "Please keep speculative or work-in-progress branches on your fork until earlier pull requests land or are closed. Once you are back within the limit, feel free to reopen this pull request or open a fresh one.",
  ];
  return lines.join("\n");
}

/**
 * Determine the latest effective review state from eligible reviewers (maintainers + trusted).
 * Reviews must be passed in chronological order (oldest -> newest) or carry `submitted_at`.
 * @param {Array<{ user?: { login?: string }, state?: string, submitted_at?: string }>} reviews
 * @param {string} author
 * @param {object} config
 * @returns {"APPROVED" | "CHANGES_REQUESTED" | "NONE"}
 */
function summarizeEligibleReviewState(reviews, author, config) {
  const authorNorm = normalizeLogin(author);
  const sorted = [...(reviews || [])].sort((a, b) => {
    const ta = Date.parse(a.submitted_at || 0) || 0;
    const tb = Date.parse(b.submitted_at || 0) || 0;
    return ta - tb;
  });

  const latestByReviewer = new Map();
  for (const rev of sorted) {
    const login = rev && rev.user && rev.user.login;
    const norm = normalizeLogin(login);
    if (
      !norm ||
      norm === authorNorm ||
      !isEligibleReviewer({ login, author_association: rev.author_association }, config)
    ) {
      continue;
    }
    const st = String(rev.state || "").toUpperCase();
    if (st === "APPROVED" || st === "CHANGES_REQUESTED") {
      latestByReviewer.set(norm, st);
    } else if (st === "DISMISSED") {
      latestByReviewer.delete(norm);
    }
  }

  let hasApproval = false;
  for (const st of latestByReviewer.values()) {
    if (st === "CHANGES_REQUESTED") return "CHANGES_REQUESTED";
    if (st === "APPROVED") hasApproval = true;
  }
  return hasApproval ? "APPROVED" : "NONE";
}

/**
 * Compute status label additions/removals for a PR.
 * `ready-to-merge` requires both reviewer approval AND green CI (when ciState is known);
 * if CI is failing/pending on an approved PR, omit `ready-to-merge` until CI passes.
 */
function computeStatusLabelPatch({
  isDraft,
  overWipLimit,
  currentLabels = [],
  reviewState = "NONE",
  ciState = "success",
}) {
  const have = new Set(currentLabels);
  const desired = new Set();

  if (overWipLimit) {
    desired.add("wip-limit");
  }

  if (!isDraft && !overWipLimit) {
    if (reviewState === "CHANGES_REQUESTED") {
      desired.add("changes-requested");
    } else if (reviewState === "APPROVED") {
      if (ciState === "success") {
        desired.add("ready-to-merge");
      }
    } else {
      desired.add("needs-review");
    }
  }

  const add = [];
  const remove = [];
  for (const lbl of STATUS_LABELS) {
    if (desired.has(lbl) && !have.has(lbl)) add.push(lbl);
    if (!desired.has(lbl) && have.has(lbl)) remove.push(lbl);
  }
  return { add, remove };
}

/**
 * Compute a PR's last non-bot activity timestamp and last stale-nudge timestamp so
 * the bot's own stale-nudge comment (which bumps `pr.updated_at`) never resets the
 * inactivity timer.
 * @param {{ pr: object, comments?: object[], reviews?: object[], lastCommitMs?: number }} input
 * @returns {{ lastActivityMs: number, lastNudgeMs: number }}
 */
function computePrActivityTimestamps({
  pr,
  comments = [],
  reviews = [],
  lastCommitMs = 0,
}) {
  let lastActivityMs = Date.parse(pr.created_at || 0) || 0;
  let lastNudgeMs = 0;

  if (Number.isFinite(lastCommitMs) && lastCommitMs > lastActivityMs) {
    lastActivityMs = lastCommitMs;
  }

  for (const c of comments || []) {
    const t = Date.parse(c.created_at || 0) || 0;
    const body = String(c.body || "");
    if (body.includes(STALE_MARKER)) {
      if (t > lastNudgeMs) lastNudgeMs = t;
      continue;
    }
    if (body.includes(WIP_MARKER)) continue;
    const isBotUser =
      (c.user && c.user.type === "Bot") ||
      normalizeLogin(c.user && c.user.login).endsWith("[bot]");
    if (isBotUser) continue;
    if (t > lastActivityMs) lastActivityMs = t;
  }

  for (const r of reviews || []) {
    const isBotUser =
      (r.user && r.user.type === "Bot") ||
      normalizeLogin(r.user && r.user.login).endsWith("[bot]");
    if (isBotUser) continue;
    const t = Date.parse(r.submitted_at || r.created_at || 0) || 0;
    if (t > lastActivityMs) lastActivityMs = t;
  }

  return { lastActivityMs, lastNudgeMs };
}

/**
 * Parse reviewer slash commands in PR comments: /ready, /changes, /recheck.
 */
function parsePrTriageCommand(rawBody) {
  const body = String(rawBody || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]+`/g, " ")
    .replace(/^[ \t]*>[^\n]*$/gm, " ")
    .trim();
  if (!body) return null;

  if (/(?<![A-Za-z0-9_])\/ready(?![A-Za-z0-9_-])/i.test(body)) return "ready";
  if (/(?<![A-Za-z0-9_])\/changes(?![A-Za-z0-9_-])/i.test(body)) return "changes";
  if (/(?<![A-Za-z0-9_])\/recheck(?![A-Za-z0-9_-])/i.test(body)) return "recheck";
  return null;
}

/**
 * Evaluate whether an open PR should be nudged as stale or closed.
 * Always enforces a two-step grace window after the nudge comment before closing.
 */
function evaluateStalePr({
  pr,
  nowMs,
  lastActivityMs,
  lastNudgeMs = 0,
  config,
}) {
  const author = pr && pr.user && pr.user.login;
  if (isMaintainer(author, config) || isBot(author, config)) {
    return { action: "none", reason: "exempt-author", idleDays: 0, graceDays: 0 };
  }

  const labels = (pr.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const exempt = new Set(config.stale.exemptLabels || []);
  for (const lbl of labels) {
    if (exempt.has(lbl)) {
      return { action: "none", reason: `exempt-label:${lbl}`, idleDays: 0, graceDays: 0 };
    }
  }

  const isDraft = Boolean(pr.draft);
  const nudgeDays = isDraft ? config.stale.draftNudgeDays : config.stale.readyNudgeDays;
  const graceDays = isDraft ? config.stale.draftCloseGraceDays : config.stale.readyCloseGraceDays;

  const idleMs = Math.max(0, nowMs - lastActivityMs);
  const idleDays = Math.floor(idleMs / DAY_MS);

  if (idleMs < nudgeDays * DAY_MS) {
    return { action: "none", reason: "active", idleDays, graceDays };
  }

  if (!lastNudgeMs || lastNudgeMs < lastActivityMs) {
    return { action: "nudge", reason: isDraft ? "stale-draft" : "stale-ready", idleDays, graceDays };
  }

  const sinceNudgeMs = Math.max(0, nowMs - lastNudgeMs);
  if (sinceNudgeMs >= graceDays * DAY_MS) {
    return { action: "close", reason: isDraft ? "expired-draft" : "expired-ready", idleDays, graceDays };
  }

  return { action: "none", reason: "in-grace-period", idleDays, graceDays };
}

function buildStaleComment({ pr, action, idleDays, graceDays }) {
  const author = pr.user.login;
  const kind = pr.draft ? "draft pull request" : "pull request";
  if (action === "nudge") {
    return [
      STALE_MARKER,
      `@${author} this ${kind} has had no activity for **${idleDays} days**.`,
      "",
      `If you are still working on it, push an update or leave a short comment. Otherwise it will close automatically in **${graceDays} days** to keep the review queue manageable (maintainers can add \`keep-open\` if it should stay open).`,
    ].join("\n");
  }
  return [
    STALE_MARKER,
    `@${author} closing this ${kind} after **${idleDays} days** without activity following the stale notice. Feel free to reopen it when you are ready to continue and within the open PR limit.`,
  ].join("\n");
}

/**
 * Bucket all open PRs for the daily digest.
 * Each item in `prs`: {
 *   number, title, html_url, draft, user: { login }, labels: string[],
 *   created_at, updated_at,
 *   ciState: "success" | "failure" | "pending" | "unknown",
 *   reviewState: "APPROVED" | "CHANGES_REQUESTED" | "NONE",
 *   approvers?: string[]
 * }
 */
function classifyOpenPrsForDigest({ prs = [], config, nowMs = Date.now() }) {
  const readyToMerge = [];
  const needsReview = [];
  const waitingOnAuthor = [];
  const draftGroups = new Map();
  let staleCount = 0;

  for (const pr of prs) {
    const labels = (pr.labels || []).map((l) => (typeof l === "string" ? l : l.name));
    if (labels.includes("stale")) staleCount += 1;

    const ageDays = Math.max(
      0,
      Math.floor((nowMs - (Date.parse(pr.created_at || 0) || nowMs)) / DAY_MS)
    );
    const updatedDays = Math.max(
      0,
      Math.floor((nowMs - (Date.parse(pr.updated_at || 0) || nowMs)) / DAY_MS)
    );
    const login = (pr.user && pr.user.login) || "unknown";

    if (pr.draft) {
      let grp = draftGroups.get(login);
      if (!grp) {
        grp = { login, count: 0, oldestDays: ageDays, newestDays: ageDays };
        draftGroups.set(login, grp);
      }
      grp.count += 1;
      if (ageDays > grp.oldestDays) grp.oldestDays = ageDays;
      if (ageDays < grp.newestDays) grp.newestDays = ageDays;
      continue;
    }

    const entry = {
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      author: login,
      labels,
      ciState: pr.ciState || "unknown",
      reviewState: pr.reviewState || "NONE",
      approvers: pr.approvers || [],
      ageDays,
      updatedDays,
    };

    const hasReadyLabel = labels.includes("ready-to-merge");
    const hasChangesLabel = labels.includes("changes-requested");
    const hasWipLimit = labels.includes("wip-limit");

    const approved = entry.reviewState === "APPROVED" || hasReadyLabel;
    const changesReq = entry.reviewState === "CHANGES_REQUESTED" || hasChangesLabel;

    if (approved && !changesReq && entry.ciState === "success" && !hasWipLimit) {
      readyToMerge.push(entry);
    } else if (changesReq || entry.ciState === "failure" || hasWipLimit) {
      waitingOnAuthor.push(entry);
    } else {
      needsReview.push({ ...entry, priorityReview: isFoundingContributor(login, config) });
    }
  }

  const byNumberAsc = (a, b) => a.number - b.number;
  readyToMerge.sort(byNumberAsc);
  // Order only the review queue, before the Discord digest takes its first ten.
  needsReview.sort((a, b) => Number(b.priorityReview) - Number(a.priorityReview) || byNumberAsc(a, b));
  waitingOnAuthor.sort(byNumberAsc);

  const draftsByAuthor = [...draftGroups.values()].sort(
    (a, b) => b.count - a.count || a.login.localeCompare(b.login)
  );
  const draftTotal = draftsByAuthor.reduce((sum, g) => sum + g.count, 0);

  return {
    totalOpen: prs.length,
    readyCount: readyToMerge.length + needsReview.length + waitingOnAuthor.length,
    staleCount,
    readyToMerge,
    needsReview,
    waitingOnAuthor,
    drafts: {
      total: draftTotal,
      byAuthor: draftsByAuthor,
    },
    maintainers: config.maintainers,
  };
}

function reviewTags(pr) {
  const areas = pr.labels.filter((l) => l.startsWith("area:") || l.startsWith("discipline:"));
  const priority = pr.priorityReview ? " **Priority review**" : "";
  return priority + (areas.length ? ` [${areas.join(", ")}]` : "");
}

function formatDigestMarkdown(digest, { repo = "permitzip/mutinybim", dateIso } = {}) {
  const dateLabel = (dateIso || new Date().toISOString()).slice(0, 10);
  const lines = [
    DIGEST_MARKER,
    `## MutinyBIM Daily PR Digest — ${dateLabel}`,
    "",
    `**Open PRs:** ${digest.totalOpen} total (${digest.readyCount} ready for review, ${digest.drafts.total} drafts, ${digest.staleCount} marked stale)`,
    "",
    `### 1. Ready for maintainer merge (${digest.readyToMerge.length})`,
  ];

  if (!digest.readyToMerge.length) {
    lines.push("_None right now._");
  } else {
    for (const pr of digest.readyToMerge) {
      const by = pr.approvers.length ? ` — approved by ${pr.approvers.map((u) => `@${u}`).join(", ")}` : "";
      lines.push(`- [#${pr.number}](${pr.url}) **${pr.title}** (@${pr.author}${by})`);
    }
  }

  lines.push("", `### 2. Needs review (${digest.needsReview.length})`);
  if (!digest.needsReview.length) {
    lines.push("_None right now._");
  } else {
    for (const pr of digest.needsReview) {
      const ciNote = pr.ciState === "pending" ? " (CI running)" : "";
      lines.push(`- [#${pr.number}](${pr.url}) ${pr.title} (@${pr.author}, ${pr.ageDays}d)${reviewTags(pr)}${ciNote}`);
    }
  }

  lines.push("", `### 3. Waiting on author (${digest.waitingOnAuthor.length})`);
  if (!digest.waitingOnAuthor.length) {
    lines.push("_None right now._");
  } else {
    for (const pr of digest.waitingOnAuthor) {
      const reasons = [];
      if (pr.ciState === "failure") reasons.push("CI red");
      if (pr.reviewState === "CHANGES_REQUESTED" || pr.labels.includes("changes-requested")) {
        reasons.push("changes requested");
      }
      if (pr.labels.includes("wip-limit")) reasons.push("over WIP limit");
      lines.push(`- [#${pr.number}](${pr.url}) ${pr.title} (@${pr.author}) — ${reasons.join(", ")}`);
    }
  }

  lines.push("", `### 4. Draft PRs (${digest.drafts.total})`);
  if (!digest.drafts.byAuthor.length) {
    lines.push("_None._");
  } else {
    for (const grp of digest.drafts.byAuthor) {
      lines.push(`- **@${grp.login}**: ${grp.count} draft${grp.count === 1 ? "" : "s"} (oldest ${grp.oldestDays}d)`);
    }
  }

  lines.push(
    "",
    `_Queue links: [Ready PRs](https://github.com/${repo}/pulls?q=is%3Apr+is%3Aopen+draft%3Afalse) · [Ready to merge](https://github.com/${repo}/pulls?q=is%3Apr+is%3Aopen+label%3Aready-to-merge)_`
  );
  return lines.join("\n");
}

function formatDiscordActor(login, discordUserIds = {}) {
  const norm = normalizeLogin(login);
  const id =
    discordUserIds[login] ||
    discordUserIds[norm] ||
    Object.entries(discordUserIds).find(([k]) => normalizeLogin(k) === norm)?.[1];
  const cleanId = id && String(id).trim();
  if (cleanId && /^\d{15,25}$/.test(cleanId)) {
    return `<@${cleanId}>`;
  }
  return `\`${login}\``;
}

function formatDiscordMentionToken(token) {
  const s = String(token || "").trim();
  if (!s) return "";
  if (/^<@(&|!)?\d{15,25}>$/.test(s)) return s;
  if (/^\d{15,25}$/.test(s)) return `<@${s}>`;
  return "";
}

function formatDigestDiscord(
  digest,
  {
    repo = "permitzip/mutinybim",
    dateIso,
    discordUserIds = {},
    readyToMergeMentions = [],
    needsReviewMentions = [],
  } = {},
) {
  const dateLabel = (dateIso || new Date().toISOString()).slice(0, 10);
  const actor = (login) => formatDiscordActor(login, discordUserIds);
  const rtmPing = readyToMergeMentions.map(formatDiscordMentionToken).filter(Boolean).join(" ");
  const nrPing = needsReviewMentions.map(formatDiscordMentionToken).filter(Boolean).join(" ");

  const header = `**MutinyBIM PR Digest (${dateLabel})** — ${digest.readyCount} ready · ${digest.drafts.total} drafts · ${digest.staleCount} stale`;
  const row = (pr) => `• [#${pr.number}](<${pr.url}>) ${pr.title} (${actor(pr.author)})`;
  const review = (pr) => row(pr) + reviewTags(pr);
  const waiting = (pr) => {
    const reasons = [];
    if (pr.ciState === "failure") reasons.push("CI red");
    if (pr.reviewState === "CHANGES_REQUESTED" || pr.labels.includes("changes-requested")) {
      reasons.push("changes requested");
    }
    if (pr.labels.includes("wip-limit")) reasons.push("over WIP limit");
    return row(pr) + (reasons.length ? ` — ${reasons.join(", ")}` : "");
  };
  const sections = [
    { name: "1. Ready to merge", prs: digest.readyToMerge, ping: rtmPing, limit: 10, format: review },
    { name: "2. Needs review", prs: digest.needsReview, ping: nrPing, limit: 10, format: review },
    { name: "3. Waiting on author", prs: digest.waitingOnAuthor, ping: "", limit: 5, format: waiting },
  ].map((section) => ({ ...section, rows: [] }));

  const top = digest.drafts.byAuthor.slice(0, 5).map((g) => `\`${g.login}\`: ${g.count}`).join(", ");
  const extraAuthors = digest.drafts.byAuthor.length - 5;
  const more = extraAuthors > 0 ? `, ${extraAuthors} more author${extraAuthors === 1 ? "" : "s"}` : "";
  const drafts = top ? `**4. Drafts (${digest.drafts.total}):** ${top}${more}` : "**4. Drafts:** 0";
  const links = `[Open ready PRs](<https://github.com/${repo}/pulls?q=is%3Apr+is%3Aopen+draft%3Afalse>) · [Ready to merge](<https://github.com/${repo}/pulls?q=is%3Apr+is%3Aopen+label%3Aready-to-merge>)`;

  // Reserve every heading, count and footer link before filling each queue
  // in order. A long row must never let a later PR jump ahead of it.
  function render() {
    const lines = [header];
    for (const { name, prs, ping, rows } of sections) {
      lines.push("", `**${name} (${prs.length})**${prs.length && ping ? ` ${ping}` : ""}`, ...rows);
      if (!prs.length) lines.push("• None");
      if (rows.length < prs.length) {
        const rest = rows.length ? `${prs.length - rows.length} more` : `${prs.length} PR${prs.length === 1 ? "" : "s"}`;
        lines.push(`• ${rest} in the GitHub summary`);
      }
    }
    return [...lines, "", drafts, links].join("\n");
  }

  const limit = 1950;
  // Even an unusually long configured mention list must not break the message.
  if (render().length > limit) {
    for (const section of sections) section.ping = "";
  }
  for (const section of sections) {
    for (const pr of section.prs.slice(0, section.limit)) {
      section.rows.push(section.format(pr));
      if (render().length > limit) {
        section.rows.pop();
        break;
      }
    }
  }
  return render();
}

module.exports = {
  DAY_MS,
  STATUS_LABELS,
  WIP_MARKER,
  STALE_MARKER,
  DIGEST_MARKER,
  loadGovernanceConfig,
  validateConfig,
  isMaintainer,
  isBot,
  isEligibleReviewer,
  matchAreaRules,
  selectReviewers,
  evaluateWipLimits,
  buildWipLimitComment,
  summarizeEligibleReviewState,
  computeStatusLabelPatch,
  computePrActivityTimestamps,
  parsePrTriageCommand,
  evaluateStalePr,
  buildStaleComment,
  classifyOpenPrsForDigest,
  formatDigestMarkdown,
  formatDigestDiscord,
};
