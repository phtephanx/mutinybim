/** @jest-environment node */
import { SLABS_EDGE_THICKENING_FEATURE, TAGS_STRUCTURAL_STYLES_FEATURE } from "@permitzip/bim-kernel";
import { clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

it("advertises structural tag styles and slab edge thickenings on both peers", () => {
  for (const peer of [clientProtocol(), serverProtocol()]) {
    expect(peerHas(peer, TAGS_STRUCTURAL_STYLES_FEATURE)).toBe(true);
    expect(peerHas(peer, SLABS_EDGE_THICKENING_FEATURE)).toBe(true);
  }
});
