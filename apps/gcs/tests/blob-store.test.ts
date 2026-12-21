import { test } from "node:test";
import assert from "node:assert/strict";
import type { HookContext } from "@w6w/types";
import gcs from "../index.ts";
import s3 from "../../aws/s3/index.ts";
import azure from "../../microsoft/azure-blob/index.ts";
import { storageFile } from "../lib/blob-store.ts";

function context(responses: Response[], display: Record<string, unknown> = {}) {
  const urls: string[] = [];
  return {
    urls,
    ctx: {
      connection: { display },
      log() {},
      fetch(input: string) {
        urls.push(input);
        const response = responses.shift();
        if (!response) throw new Error("Unexpected request");
        return Promise.resolve(response);
      },
    } as unknown as HookContext,
  };
}

test("storage apps declare the same interface using their own actions", () => {
  for (const app of [gcs, s3, azure]) {
    const conformance = app.interfaces!.find((i) =>
      i.interfaceId === "blob-store@1"
    )!;
    assert(conformance);
    for (const key of ["list", "get"] as const) {
      const method = conformance.methods[key];
      const action = app.actions!.find((a) => a.key === method.uses.action);
      assert(action);
      assert(["read", "search"].includes(action.type));
      assert(!("app" in method.uses));
    }
  }
});

test("storage file actions return exact base64 bytes through each app's authenticated fetch", async () => {
  const bytes = new Uint8Array([0, 255, 10]);
  for (
    const [app, inputs, display, responses] of [
      [
        gcs,
        { bucket: "my-bucket", path: "reports/Case.bin", maxBytes: 10 },
        {},
        [Response.json({ size: "3", generation: "42" }), new Response(bytes)],
      ],
      [s3, { bucket: "my-bucket", path: "reports/Case.bin", maxBytes: 10 }, {
        region: "us-east-1",
      }, [new Response(bytes)]],
      [
        azure,
        { container: "my-container", path: "reports/Case.bin", maxBytes: 10 },
        { account: "mystorage" },
        [new Response(bytes)],
      ],
    ] as const
  ) {
    const { ctx, urls } = context([...responses], display);
    const result = await app.actions!.find((a) => a.key === "storage-get")!
      .execute(inputs, ctx) as { encoding: string; content: string };
    assert.equal(result.encoding, "base64");
    assert.deepEqual(Buffer.from(result.content, "base64"), Buffer.from(bytes));
    assert(urls.every((url) => url.includes("Case.bin")));
  }
});

test("storage list adapters retain folders and provider pagination", async () => {
  for (
    const [app, inputs, display, response] of [
      [
        gcs,
        { bucket: "my-bucket", path: "reports/", cursor: "first", limit: 100 },
        {},
        Response.json({
          items: [{ name: "reports/a", size: "3" }],
          prefixes: ["reports/sub/"],
          nextPageToken: "next",
        }),
      ],
      [
        s3,
        { bucket: "my-bucket", path: "reports/", cursor: "first", limit: 100 },
        { region: "us-east-1" },
        new Response(
          "<ListBucketResult><Contents><Key>reports/a</Key><Size>3</Size></Contents><CommonPrefixes><Prefix>reports/sub/</Prefix></CommonPrefixes><NextContinuationToken>next</NextContinuationToken></ListBucketResult>",
        ),
      ],
      [
        azure,
        {
          container: "my-container",
          path: "reports/",
          cursor: "first",
          limit: 100,
        },
        { account: "mystorage" },
        new Response(
          "<EnumerationResults><Blobs><Blob><Name>reports/a</Name><Properties><Content-Length>3</Content-Length></Properties></Blob><BlobPrefix><Name>reports/sub/</Name></BlobPrefix></Blobs><NextMarker>next</NextMarker></EnumerationResults>",
        ),
      ],
    ] as const
  ) {
    const { ctx } = context([response], display);
    const result = await app.actions!.find((a) => a.key === "storage-list")!
      .execute(inputs, ctx) as {
        entries: Array<{ path: string; type: string }>;
        nextCursor: string;
      };
    assert.equal(result.nextCursor, "next");
    assert.deepEqual(result.entries.map((e) => [e.path, e.type]), [[
      "reports/sub/",
      "dir",
    ], ["reports/a", "file"]]);
  }
});

test("binary storage helper bounds actual streamed bytes and reports missing objects", async () => {
  assert.deepEqual(await storageFile(new Response("oversize"), 3), {
    tooLarge: true,
  });
  assert.equal(
    await storageFile(new Response(null, { status: 404 }), 10),
    null,
  );
});
