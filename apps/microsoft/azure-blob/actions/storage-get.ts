import type { ActionDefinition } from "@w6w/types";
import { storageFile } from "../lib/blob-store.ts";
import { BlobClient, blobName, containerName } from "../lib/client.ts";
import { CONTAINER_PARAM } from "../lib/params.ts";

export default {
  key: "storage-get",
  description: "Read a storage object as capped base64 bytes.",
  type: "read",
  resource: "blob",
  title: "Read storage file",
  params: [CONTAINER_PARAM, {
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
    const client = new BlobClient(ctx);
    return storageFile(
      await ctx.fetch(
        `${client.host}/${encodeURIComponent(containerName(input.container))}/${
          encodeURIComponent(blobName(input.path))
        }`,
      ),
      input.maxBytes,
    );
  },
} satisfies ActionDefinition;
