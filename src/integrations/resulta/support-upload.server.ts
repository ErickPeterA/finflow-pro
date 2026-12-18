import { createResultaSupportClient } from "./support-client.server";

export const supportImageLimit = 5 * 1024 * 1024;
const multipartLimit = supportImageLimit + 16 * 1024;
const supportedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export class SupportUploadRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = "SupportUploadRequestError";
  }
}

export async function readSupportUpload(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    throw new SupportUploadRequestError(415, "expected_multipart");
  }

  const reader = request.body?.getReader();
  if (!reader) throw new SupportUploadRequestError(400, "invalid_multipart");

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > multipartLimit) {
        await reader.cancel().catch(() => undefined);
        throw new SupportUploadRequestError(413, "payload_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Blob(chunks);
  const form = await new Response(body, { headers: { "content-type": contentType } })
    .formData()
    .catch(() => null);
  const entries = form ? [...form.entries()] : [];
  const file = entries[0]?.[1];
  if (
    entries.length !== 1 ||
    entries[0]?.[0] !== "file" ||
    !file ||
    typeof file === "string" ||
    !file.size
  ) {
    throw new SupportUploadRequestError(400, "expected_one_file");
  }
  if (file.size > supportImageLimit) {
    throw new SupportUploadRequestError(413, "payload_too_large");
  }
  if (!supportedImageTypes.has(file.type)) {
    throw new SupportUploadRequestError(415, "unsupported_image");
  }

  return file;
}

export async function forwardSupportUpload(ticketId: string, file: File) {
  return createResultaSupportClient().uploadAttachment(ticketId, file, file.name || "imagem");
}
