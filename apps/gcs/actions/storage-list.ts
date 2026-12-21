import type { ActionDefinition } from "@w6w/types";
import objectList from "./object-list.ts";
import { BUCKET_PARAM } from "../lib/params.ts";

export default {
  key: "storage-list",
  description: "List direct children in a connected storage folder with optional pagination.",
  type: "search",
  resource: "object",
  title: "Browse storage folder",
  params: [BUCKET_PARAM, { key: "path", label: "Path", type: "string" }, {
    key: "cursor",
    label: "Cursor",
    type: "string",
  }, { key: "limit", label: "Page size", type: "number", default: 100 }],
  output: [{ key: "entries", label: "Entries", type: "array" }, {
    key: "nextCursor",
    label: "Next page",
    type: "string",
  }],
  async execute(input, ctx) {
    const data = await objectList.execute({
      bucket: input.bucket,
      prefix: input.path,
      delimiter: "/",
      pageToken: input.cursor,
      maxResults: input.limit,
    }, ctx) as {
      objects: Array<
        { name: string; size?: string; updated?: string; generation?: string }
      >;
      prefixes: string[];
      nextPageToken?: string;
    };
    return {
      entries: [
        ...data.prefixes.map((path) => ({ path, type: "dir" })),
        ...data.objects.map((o) => ({
          path: o.name,
          type: "file",
          size: Number(o.size ?? 0),
          updated: o.updated,
          sha: o.generation,
        })),
      ],
      nextCursor: data.nextPageToken,
    };
  },
} satisfies ActionDefinition;
