/**
 * @jest-environment node
 *
 * This release advertises `schedules:footer_notes`, so list schedule footer
 * note steps (`set_footer_notes`, `patch_footer_note`, `remove_footer_note`)
 * work between peers of this release, while older peers receive a clear
 * refusal instead of a parse error.
 */
import { SCHEDULES_FOOTER_NOTES_FEATURE } from "@permitzip/bim-kernel";
import { CLIENT_FEATURES, PROTOCOL_FEATURES, SERVER_FEATURES, clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

describe("schedule footer notes protocol", () => {
  it("both sides of this release advertise schedule footer note steps", () => {
    expect(PROTOCOL_FEATURES.schedulesFooterNotes).toBe(SCHEDULES_FOOTER_NOTES_FEATURE);
    expect(CLIENT_FEATURES).toContain(SCHEDULES_FOOTER_NOTES_FEATURE);
    expect(SERVER_FEATURES).toContain(SCHEDULES_FOOTER_NOTES_FEATURE);
    expect(peerHas(serverProtocol(), SCHEDULES_FOOTER_NOTES_FEATURE)).toBe(true);
    expect(peerHas(clientProtocol(), SCHEDULES_FOOTER_NOTES_FEATURE)).toBe(true);
  });
});
