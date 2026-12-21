import type { ActionDefinition } from "@w6w/types";
import { storageFile } from "../lib/blob-store.ts";
import { hostFromConnection } from "../lib/connection.ts";
import { encodeS3Key } from "../lib/s3-path.ts";

export default {
  key: "storage-get",
  description: "Read a storage object as capped base64 bytes.",
  type: "read",
  resource: "object",
  title: "Read storage file",
  params: [{ key: "bucket", label: "Bucket", type: "string", required: true }, {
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
    return storageFile(
      await ctx.fetch(
        `https://${hostFromConnection(ctx.connection)}/${
          encodeURIComponent(String(input.bucket))
        }/${encodeS3Key(String(input.path))}`,
      ),
      input.maxBytes,
    );
  },
} satisfies ActionDefinition;
