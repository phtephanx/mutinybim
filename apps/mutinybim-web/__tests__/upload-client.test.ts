/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { uploadFile } from "../client/upload";

const file = new File(["hello"], "notes.pdf");
const id = "48821acc-23ca-4db4-980f-336972cc63ab";
const base = "/api/models/demo/uploads";
const target = { id, url: base + "/" + id + "/content", headers: { "content-type": "application/octet-stream", "if-none-match": "*" } };
const send = jest.fn();
const open = jest.fn();
const header = jest.fn();

class UploadRequest {
  upload = {};
  open = open;
  setRequestHeader = header;
  status = 201;
  onload?: () => void;
  onloadend?: () => void;
  send(data: File) {
    send(data);
    this.onload?.();
    this.onloadend?.();
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { XMLHttpRequest: UploadRequest });
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  jest.restoreAllMocks();
});

test("a malformed upload target never reaches storage", async () => {
  jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ ...target, headers: { bad: 1 } }));
  await expect(uploadFile("demo", file, new AbortController().signal)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test.each([
  { ...target, url: " " },
  { ...target, url: "http://storage.example.test/files/uploads/" + id },
  { ...target, url: "//storage.example.test/files/uploads/" + id },
  { ...target, url: "/api/models/other/uploads/" + id + "/content" },
  { ...target, url: base + "/48821acc-23ca-4db4-980f-336972cc63ac/content" },
  { ...target, headers: { "content-type": "application/octet-stream" } },
  { ...target, headers: { ...target.headers, "bad name": "value" } },
])("a malformed or mismatched destination is rejected before opening a PUT ($#)", async reply => {
  jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(reply)).mockResolvedValueOnce(Response.json({ id }));
  await expect(uploadFile("demo", file, new AbortController().signal)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test.each(["https://storage.example.test", "http://127.0.0.1:9000"])("a signed destination on %s keeps the original URL and headers", async origin => {
  const url = origin + "/files/uploads/" + id + "?signature=a%2Bb";
  jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ ...target, url })).mockResolvedValueOnce(Response.json({ id }));
  await expect(uploadFile("demo", file, new AbortController().signal)).resolves.toBe(id);
  expect(open).toHaveBeenCalledWith("PUT", url);
  expect(header).toHaveBeenCalledWith("if-none-match", "*");
  expect(send).toHaveBeenCalledWith(file);
});

test("an upload commits the returned id and accepts additional server fields", async () => {
  const post = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ ...target, extra: true }))
    .mockResolvedValueOnce(Response.json({ id }));
  await expect(uploadFile("demo", file, new AbortController().signal)).resolves.toBe(id);
  expect(open).toHaveBeenCalledWith("PUT", target.url);
  expect(header).toHaveBeenCalledWith("content-type", "application/octet-stream");
  expect(send).toHaveBeenCalledWith(file);
  expect(post.mock.calls.map(call => call[0])).toEqual([base, base + "/" + id + "/commit"]);
});

test("a mismatched commit receipt triggers the conditional cancel", async () => {
  const post = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(target))
    .mockResolvedValueOnce(Response.json({ id: "different" }))
    .mockResolvedValueOnce(Response.json({ cancelled: true }));
  await expect(uploadFile("demo", file, new AbortController().signal)).rejects.toThrow();
  expect(post.mock.calls.map(call => call[0])).toEqual([base, base + "/" + id + "/commit", base + "/" + id + "/cancel"]);
});
