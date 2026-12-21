/** Binary-safe blob-store@1 results for storage adapter actions. Auth stays in the app runtime. */
export async function storageFile(response: Response, maxBytes: unknown) {
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Storage read failed (HTTP ${response.status}).`);
  }
  const limit =
    typeof maxBytes === "number" && Number.isSafeInteger(maxBytes) &&
      maxBytes > 0
      ? Math.min(maxBytes, 100 * 1024 * 1024)
      : 25 * 1024 * 1024;
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    return { tooLarge: true };
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader?.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return {
    content: btoa(binary),
    encoding: "base64",
    size,
    contentType: response.headers.get("content-type") ??
      "application/octet-stream",
    sha: response.headers.get("x-goog-generation") ??
      response.headers.get("x-ms-version-id") ?? response.headers.get("etag") ??
      undefined,
  };
}
