import { SCHEMA } from "../lib/schema.ts";

/** Introspection metadata for testing editor discovery without a partner credential. */
export const schemaResponse = {
  data: {
    __schema: {
      types: [...SCHEMA].map(([name, fields]) => ({
        kind: "OBJECT",
        name,
        fields: [...fields].map(([name, field]) => ({
          name,
          description: `DICE ${name}`,
          args: field.args.map((name) => ({
            name,
            defaultValue: null,
            type: { kind: "SCALAR", name: "String" },
          })),
          type: { kind: field.type ? "OBJECT" : "SCALAR", name: field.type ?? "String" },
        })),
      })),
    },
  },
};

export const record = { id: "record-7", total: 1234, missing: null };
export const connection = {
  edges: [{ node: record, cursor: "opaque-edge" }],
  totalCount: 12,
  pageInfo: { hasNextPage: true, endCursor: "opaque-next" },
};
export const unauthorized = {
  error: "unauthorized",
  description: "unauthorized",
  key: "error_unauthorized",
};
export const viewer = { id: "partner-4", name: "Venue" };
