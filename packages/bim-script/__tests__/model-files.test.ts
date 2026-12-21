/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { createServer } from "node:http";
import { modelFiles } from "../src/model-files";

test("a host-side upload sends only the signed headers to storage and cancels failed writes", async () => {
  const id = "44b588a0-d7a0-46a6-9d13-91352c84ee21";
  const calls: string[] = [];
  let origin = "";
  let failure = false;
  const server = createServer((req, res) => {
    const path = req.url ?? "";
    calls.push([req.method, path, req.headers.authorization ?? "anonymous"].join(" "));
    req.resume();
    res.setHeader("content-type", "application/json");
    if (path === "/bucket") {
      res.statusCode = failure ? 412 : 200;
      res.end();
    } else if (path.endsWith("/uploads")) {
      res.end(JSON.stringify({ id, url: origin + "/bucket", headers: { "content-type": "application/octet-stream", "if-none-match": "*" } }));
    } else res.end(JSON.stringify({ id }));
  });
  await new Promise<void>(accept => server.listen(0, "127.0.0.1", accept));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing port");
    origin = "http://127.0.0.1:" + address.port;
    const files = modelFiles(origin, "design", "fixture");
    const data = new Blob(["bytes"]);
    await expect(files.upload("test.dxf", data)).resolves.toEqual({ id });
    failure = true;
    await expect(files.upload("test.dxf", data)).rejects.toMatchObject({ status: 412 });
    const base = "/api/models/design/uploads";
    expect(calls).toEqual(["commit", "cancel"].flatMap(end => [
      `POST ${base} Bearer fixture`, "PUT /bucket anonymous", `POST ${base}/${id}/${end} Bearer fixture`,
    ]));
    expect(() => modelFiles(origin, "../", "fixture")).toThrow();
    expect(() => modelFiles("http://storage.example", "design", "fixture")).toThrow();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("IFC links use registry discipline ids and bounded placement changes", async () => {
  const { ifcChange } = await import("../src/model-files");
  const id = "44b588a0-d7a0-46a6-9d13-91352c84ee21";
  const input = { action: "link", fileId: id, label: "Floor", disciplines: ["fp.sprinkler_wet"] };
  expect(ifcChange.safeParse(input).success).toBe(true);
  expect(ifcChange.safeParse({ ...input, fileId: "../other" }).success).toBe(false);
  expect(ifcChange.safeParse({ action: "update", referenceId: id, patch: { adjustment: { x: 0, y: 0, z: 0, rotationDeg: 360 } } }).success).toBe(false);
});
