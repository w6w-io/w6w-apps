import type { HookContext } from "@w6w/types";

export const API_URL = "https://partners-endpoint.dice.fm/graphql";
export const VIEWER_QUERY = "query W6WViewer { viewer { id name } }";

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A live missing/invalid-token probe returns this envelope before GraphQL runs. */
export function isUnauthorized(body: unknown): boolean {
  return isObject(body) && body.error === "unauthorized" && body.key === "error_unauthorized";
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** A response path (`viewer.orders.edges.0.node.fan`): schema names and indices only. */
function errorPath(error: Record<string, unknown>): string | undefined {
  const path = error.path;
  if (!Array.isArray(path) || !path.length) return undefined;
  const parts = path.map((p) =>
    typeof p === "number" || (typeof p === "string" && IDENT.test(p)) ? String(p) : undefined
  );
  return parts.every((p) => p !== undefined) ? parts.join(".") : undefined;
}

/**
 * Where in the inputs a validation error points, read from the two message shapes GraphQL servers
 * use (`at "where.purchasedAt.gte"`, or Absinthe's `In field "purchasedAt": In field "gte"`), and
 * the scalar it expected. Only identifier-shaped tokens are kept: never the offending value.
 */
function inputLocation(message: unknown): string | undefined {
  if (typeof message !== "string") return undefined;
  const variable = /\$([A-Za-z_]\w{0,63})/.exec(message)?.[1];
  const at = /\bat "([A-Za-z_][\w.[\]]{0,200})"/.exec(message)?.[1];
  const fields = [...message.matchAll(/In field "([A-Za-z_]\w{0,63})"/g)].map((m) => m[1]);
  const where = at ?? (fields.length ? [variable, ...fields].filter(Boolean).join(".") : variable);
  if (!where) return undefined;
  const expected = /Expected type "?([A-Za-z_]\w{0,63})/.exec(message)?.[1];
  return expected ? `${where} (expected ${expected})` : where;
}

/**
 * Turn a GraphQL `errors` array into a message that says what kind of failure it was. A bad token
 * never gets here: DICE answers it with the `error_unauthorized` envelope before GraphQL runs. Raw
 * upstream messages are not echoed (they can quote values or personal data); only schema names.
 */
export function describeErrors(errors: unknown[]): string {
  const objects = errors.filter(isObject);
  const count = `${errors.length} GraphQL error${errors.length === 1 ? "" : "s"}`;
  // No `path` means the request was refused before any field ran: a validation error.
  const invalid = objects.filter((e) => errorPath(e) === undefined);
  if (invalid.length === objects.length) {
    const where = [...new Set(invalid.map((e) => inputLocation(e.message)).filter(Boolean))];
    return `DICE rejected the request as invalid (${count})` +
      (where.length ? ` at ${where.join(", ")}` : "") +
      ". Check the input values: dates must be ISO 8601, such as 2026-12-11T00:00:00Z. " +
      "The token was accepted, so the connection is not the problem.";
  }
  const paths = [...new Set(objects.map(errorPath).filter(Boolean))].slice(0, 3);
  return `DICE could not return ${paths.join(", ")} (${count}). The token was accepted; it may ` +
    "not have access to that data, or DICE failed on it. Try removing those fields.";
}

export async function responseData(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  if (isUnauthorized(body)) throw new Error("DICE rejected the API token (error_unauthorized).");
  if (!isObject(body)) {
    throw new Error(`DICE returned a non-object response (HTTP ${response.status}).`);
  }
  // Never return partial data as a complete ticket-holder or financial result.
  // Do not echo arbitrary upstream messages: they may contain query values or personal data.
  if (Array.isArray(body.errors) && body.errors.length) {
    throw new Error(describeErrors(body.errors));
  }
  if (body.errors !== undefined && !Array.isArray(body.errors)) {
    throw new Error("DICE returned malformed GraphQL errors.");
  }
  if (!response.ok) throw new Error(`DICE request failed (HTTP ${response.status}).`);
  if (!isObject(body.data)) throw new Error("DICE returned no GraphQL data object.");
  return body.data;
}

/** DICE's Cloudflare edge answers these when the origin hiccups; its own body says "retryable". */
export const GATEWAY_STATUSES = new Set([502, 503, 504]);
/** Waits before each retry of a gateway failure. Tests set this to zeros. */
export const retryPolicy = { delaysMs: [1000, 3000] };

export interface QueryOptions {
  /** Retry a gateway failure. Off for caller-authored documents, which may not be idempotent. */
  retry?: boolean;
}

export async function query(
  ctx: HookContext,
  document: string,
  variables: Record<string, unknown> = {},
  operationName?: string,
  options: QueryOptions = {},
): Promise<Record<string, unknown>> {
  const body = JSON.stringify({
    query: document,
    variables,
    ...(operationName ? { operationName } : {}),
  });
  const delays = options.retry === false ? [] : retryPolicy.delaysMs;
  for (let attempt = 0;; attempt++) {
    const response = await ctx.fetch(API_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body,
    });
    if (!GATEWAY_STATUSES.has(response.status)) return responseData(response);
    await response.body?.cancel();
    if (attempt >= delays.length) {
      throw new Error(
        `DICE is temporarily unavailable (HTTP ${response.status} from its gateway` +
          (delays.length ? `, ${attempt + 1} attempts` : "") + "); try again in a minute.",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
  }
}

export function objectInput(value: unknown, field: string): Record<string, unknown> {
  if (value === undefined || value === "") return {};
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error(`${field} must be a JSON object.`);
    }
  }
  if (!isObject(parsed)) throw new Error(`${field} must be a JSON object.`);
  return parsed;
}

export function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is required.`);
  return value;
}
