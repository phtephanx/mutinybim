import { withLintRank, type RuleDef } from "@permitzip/bim-lint";
import { conduitRules } from "./conduit";
import { electricalRules, processRules } from "./electrical";
import { feederRacewayRule } from "./feeder-raceways";
import { loadVoltageRules } from "./load-voltage";
import { PHOTOMETRIC_LINT_RULES } from "./photometrics";
import { fireAlarmRules } from "../fire-alarm/lint";

export { conduitRules } from "./conduit";
export { electricalRules, processRules } from "./electrical";
export { loadVoltageRules } from "./load-voltage";
export { PHOTOMETRIC_LINT_RULES } from "./photometrics";

/** Electrical's lint rules at the places they ran when they were built in: distribution after documents, conduit/cable bend and size checks, the load voltage check with the shared load rules, photometrics & egress compliance, and issue checks last. */
export const ELECTRICAL_LINT_RULES: readonly RuleDef[] = [...withLintRank(electricalRules, 600), ...withLintRank(conduitRules, 650), ...withLintRank(loadVoltageRules, 700), ...withLintRank([feederRacewayRule], 710), ...withLintRank(fireAlarmRules, 720), ...withLintRank(PHOTOMETRIC_LINT_RULES, 920), ...withLintRank(processRules, 1300)];
