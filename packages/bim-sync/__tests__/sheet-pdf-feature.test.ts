/** @jest-environment node */
import { SHEET_PDF_FEATURE } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES, clientProtocol, peerHas, serverProtocol } from "../src/protocol-version";

it("advertises PDF placement to current peers only", () => {
  const feature = PROTOCOL_FEATURES.documentsSheetPdf;
  expect(feature).toBe(SHEET_PDF_FEATURE);
  for (const protocol of [clientProtocol(), serverProtocol()]) {
    expect(peerHas(protocol, feature)).toBe(true);
    expect(peerHas({ ...protocol, features: protocol.features.filter(id => id !== feature) }, feature)).toBe(false);
  }
  expect(peerHas(undefined, feature)).toBe(false);
});
