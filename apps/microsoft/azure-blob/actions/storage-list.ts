import type { ActionDefinition } from "@w6w/types";
import blobList from "./blob-list.ts";
import { CONTAINER_PARAM } from "../lib/params.ts";

export default {
  key: "storage-list",
  description: "List direct children in a connected storage folder with optional pagination.",
  type: "search",
  resource: "blob",
  title: "Browse storage folder",
  params: [CONTAINER_PARAM, { key: "path", label: "Path", type: "string" }, {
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
    const data = await blobList.execute({
      container: input.container,
      prefix: input.path,
      delimiter: "/",
      marker: input.cursor,
      maxResults: input.limit,
    }, ctx) as {
      prefixes: string[];
      blobs: Array<Record<string, unknown>>;
      nextMarker?: string;
    };
    return {
      entries: [
        ...data.prefixes.map((path) => ({ path, type: "dir" })),
        ...data.blobs.map((o) => ({
          path: o.name,
          type: "file",
          size: Number(o["Content-Length"] ?? 0),
          updated: o["Last-Modified"],
          sha: o.Etag,
        })),
      ],
      nextCursor: data.nextMarker,
    };
  },
} satisfies ActionDefinition;
