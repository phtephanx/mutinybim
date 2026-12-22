import { fileURLToPath } from "node:url";

/** Shared by the hosted server's editor startup and the prebuilt container bundle. */
export const hostedEditorInputs = {
  fileWorker: true,
  entry: fileURLToPath(new URL("../client/entry.tsx", import.meta.url)),
  cssSources: [
    fileURLToPath(new URL("../client/ApprovalNotices.tsx", import.meta.url)),
    fileURLToPath(new URL("../client/Reviews.tsx", import.meta.url)),
    fileURLToPath(new URL("../client/SharedSheet.tsx", import.meta.url)),
    fileURLToPath(new URL("../client/PublishReview.tsx", import.meta.url)),
  ],
};
