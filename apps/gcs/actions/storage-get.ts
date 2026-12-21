import type { ActionDefinition } from "@w6w/types";
import { storageFile } from "../lib/blob-store.ts";
import { API_BASE, bucketName, objectName } from "../lib/client.ts";
import { BUCKET_PARAM } from "../lib/params.ts";

export default {
  key: "storage-get",
  description: "Read a storage object as capped base64 bytes.",
  type: "read",
  resource: "object",
  title: "Read storage file",
  params: [BUCKET_PARAM, {
    key: "path",
    label: "Path",
    type: "string",
    required: true,
  }, { key: "maxBytes", label: "Maximum bytes", type: "number" }],
  output: [
    { key: "content", label: "Base64 bytes", type: "string" },
    { key: "encoding", label: "Encoding", type: "string" },
    { key: "sha", label: "Version", type: "string" },
    { key: "contentType", label: "Content type", type: "string" },
    { key: "tooLarge", label: "Size limit exceeded", type: "boolean" },
  ],
  async execute(input, ctx) {
    const url = `${API_BASE}/b/${
      encodeURIComponent(bucketName(input.bucket))
    }/o/${encodeURIComponent(objectName(input.path))}`;
    const meta = await ctx.fetch(`${url}?fields=size,generation`);
    if (meta.status === 404) return null;
    if (!meta.ok) {
      throw new Error(`Storage metadata failed (HTTP ${meta.status}).`);
    }
    const data = await meta.json() as { size: string; generation: string };
    if (
      typeof input.maxBytes === "number" && Number(data.size) > input.maxBytes
    ) return { tooLarge: true };
    return storageFile(
      await ctx.fetch(
        `${url}?${new URLSearchParams({
          alt: "media",
          generation: data.generation,
        })}`,
      ),
      input.maxBytes,
    );
  },
} satisfies ActionDefinition;
