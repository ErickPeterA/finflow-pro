import assert from "node:assert/strict";
import test from "node:test";
import {
  readSupportUpload,
  supportImageLimit,
  SupportUploadRequestError,
} from "./support-upload.server";

function uploadRequest(file: Blob, name = "print.png") {
  const form = new FormData();
  form.append("file", file, name);
  return new Request("http://localhost/api/support", { method: "POST", body: form });
}

test("proxy aceita um único PNG, JPG ou WebP de até 5 MB", async () => {
  for (const type of ["image/png", "image/jpeg", "image/webp"]) {
    const file = await readSupportUpload(uploadRequest(new Blob(["imagem"], { type })));
    assert.equal(file.type, type);
  }
});

test("proxy rejeita tipo não suportado", async () => {
  await assert.rejects(
    () => readSupportUpload(uploadRequest(new Blob(["texto"], { type: "text/plain" }))),
    (error: unknown) =>
      error instanceof SupportUploadRequestError && error.status === 415,
  );
});

test("proxy rejeita imagem maior que 5 MB", async () => {
  await assert.rejects(
    () =>
      readSupportUpload(
        uploadRequest(new Blob([new Uint8Array(supportImageLimit + 1)], { type: "image/png" })),
      ),
    (error: unknown) =>
      error instanceof SupportUploadRequestError && error.status === 413,
  );
});
