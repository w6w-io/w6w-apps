import type { HookContext } from "@w6w/types";
import { isObject, query } from "./client.ts";
import type { FieldDef, Schema } from "./schema.ts";

const NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;
const typeRef = (depth: number): string =>
  `kind name${depth ? ` ofType { ${typeRef(depth - 1)} }` : ""}`;

export const SCHEMA_QUERY = `query W6WFieldSchema {
  __schema {
    types {
      kind name
      fields(includeDeprecated: false) {
        name description
        args { name defaultValue type { kind name } }
        type { ${typeRef(6)} }
      }
    }
  }
}`;

/** Read metadata only, with the host's signed fetch. No customer records are requested. */
export async function liveSchema(ctx: HookContext): Promise<Schema> {
  const data = await query(ctx, SCHEMA_QUERY, {}, undefined, { retry: false });
  if (!isObject(data.__schema) || !Array.isArray(data.__schema.types)) {
    throw new Error("DICE did not provide its GraphQL field schema.");
  }
  const schema: Schema = new Map();
  for (const item of data.__schema.types) {
    if (
      !isObject(item) || typeof item.name !== "string" || !NAME.test(item.name) ||
      item.name.startsWith("__") || !["OBJECT", "INTERFACE"].includes(String(item.kind))
    ) continue;
    if (!Array.isArray(item.fields)) throw new Error("DICE returned an incomplete field schema.");
    const fields = new Map<string, FieldDef>();
    for (const field of item.fields) {
      if (
        !isObject(field) || typeof field.name !== "string" || !NAME.test(field.name) ||
        !Array.isArray(field.args)
      ) throw new Error("DICE returned an invalid field schema.");
      let type = field.type;
      for (
        let i = 0;
        i < 8 && isObject(type) && ["LIST", "NON_NULL"].includes(String(type.kind));
        i++
      ) {
        type = type.ofType;
      }
      if (!isObject(type) || typeof type.name !== "string" || !NAME.test(type.name)) {
        throw new Error("DICE returned an invalid field type.");
      }
      // Unions need fragments, which the picker deliberately does not generate.
      if (!["SCALAR", "ENUM", "OBJECT", "INTERFACE"].includes(String(type.kind))) continue;
      const args: string[] = [];
      const requiredArgs: string[] = [];
      for (const arg of field.args) {
        if (
          !isObject(arg) || typeof arg.name !== "string" || !NAME.test(arg.name) ||
          !isObject(arg.type)
        ) throw new Error("DICE returned an invalid field argument.");
        args.push(arg.name);
        if (arg.type.kind === "NON_NULL" && arg.defaultValue == null) requiredArgs.push(arg.name);
      }
      fields.set(field.name, {
        type: ["OBJECT", "INTERFACE"].includes(String(type.kind)) ? type.name : null,
        args,
        requiredArgs,
        ...(typeof field.description === "string" ? { description: field.description } : {}),
      });
    }
    schema.set(item.name, fields);
  }
  if (!schema.size) throw new Error("DICE returned an empty field schema.");
  for (const fields of schema.values()) {
    for (const field of fields.values()) {
      if (field.type && !schema.has(field.type)) {
        throw new Error("DICE returned an incomplete field schema.");
      }
    }
  }
  return schema;
}
