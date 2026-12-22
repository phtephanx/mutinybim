/** @jest-environment node */
import { ALIGNMENT_GUIDES_FEATURE, TITLE_BLOCK_BORDERS_FEATURE } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES, clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

it("advertises title block alignment guides to current peers only", () => {
  const feature = PROTOCOL_FEATURES.documentsAlignmentGuides;
  expect(feature).toBe(ALIGNMENT_GUIDES_FEATURE);
  for (const protocol of [clientProtocol(), serverProtocol()]) {
    expect(peerHas(protocol, feature)).toBe(true);
    expect(peerHas({ ...protocol, features: protocol.features.filter(id => id !== feature) }, feature)).toBe(false);
  }
  expect(peerHas(undefined, feature)).toBe(false);
});

it("advertises custom frame edges separately from alignment guides", () => {
  expect(PROTOCOL_FEATURES.documentsTitleBlockBorders).toBe(TITLE_BLOCK_BORDERS_FEATURE);
  for (const protocol of [clientProtocol(), serverProtocol()]) {
    expect(peerHas(protocol, TITLE_BLOCK_BORDERS_FEATURE)).toBe(true);
    const older = { ...protocol, features: protocol.features.filter(id => id !== TITLE_BLOCK_BORDERS_FEATURE) };
    expect(peerHas(older, ALIGNMENT_GUIDES_FEATURE)).toBe(true);
    expect(peerHas(older, TITLE_BLOCK_BORDERS_FEATURE)).toBe(false);
  }
});
