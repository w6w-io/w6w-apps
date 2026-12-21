import type { ActionDefinition } from "@w6w/types";
import objectList from "./object-list.ts";

export default {
  key: "storage-list",
  description: "List direct children in a connected storage folder with optional pagination.",
  type: "search",
  resource: "object",
  title: "Browse storage folder",
  params: [
    { key: "bucket", label: "Bucket", type: "string", required: true },
    { key: "path", label: "Path", type: "string" },
    { key: "cursor", label: "Cursor", type: "string" },
    { key: "limit", label: "Page size", type: "number", default: 100 },
  ],
  output: [{ key: "entries", label: "Entries", type: "array" }, {
    key: "nextCursor",
    label: "Next page",
    type: "string",
  }],
  async execute(input, ctx) {
    const data = await objectList.execute({
      bucket: String(input.bucket),
      prefix: String(input.path ?? ""),
      delimiter: "/",
      continuationToken: input.cursor as string | undefined,
      maxKeys: input.limit as number | undefined,
    }, ctx);
    return {
      entries: [
        ...data.commonPrefixes.map((path) => ({ path, type: "dir" })),
        ...data.objects.map((o) => ({
          path: o.key,
          type: "file",
          size: o.size,
          updated: o.lastModified,
          sha: o.etag,
        })),
      ],
      nextCursor: data.nextContinuationToken,
    };
  },
} satisfies ActionDefinition;
