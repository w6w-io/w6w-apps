# Storage adapter apps

Studio Files mounts storage through the existing `blob-store@1` interface, also used by
repository sync. Provider behavior belongs in an app. Installing a new conforming app makes it
discoverable without adding a provider enum, HTTP client or credential adapter to the server.

For file browsing, an app must bind `list` and `get` to its own `search` or `read` actions.
Normal app authentication, credential refresh, policy and network restrictions apply.
The folder uses an account connection so unattended workflows can read it.

```ts
interfaces: [{
  interfaceId: "blob-store@1",
  methods: {
    list: {
      uses: { action: "storage-list" },
      with: {
        bucket: { $: "inputs.repository" },
        path: { $: "inputs.path" },
        cursor: { $: "inputs.cursor" },
        limit: { $: "inputs.limit" },
      },
    },
    get: {
      uses: { action: "storage-get" },
      with: {
        bucket: { $: "inputs.repository" },
        path: { $: "inputs.path" },
        maxBytes: { $: "inputs.maxBytes" },
      },
    },
  },
}]
```

The example's `bucket` parameter is declared by the app's actions. Files derives the source
settings from those schemas and the mappings: it renders the bucket's label, type, default,
required flag and validation, and stores its value as `inputs.repository`. An adapter can use
other input names such as `workspace`; there is no host list of provider-specific fields.
Use direct `{ $: "inputs.<name>" }` mappings for editable source settings. Mark secrets in the
app's authentication schema rather than exposing them as mount settings.

Files owns `path`, `cursor`, `limit` and `maxBytes`. These are supplied at invocation and are
excluded from the source settings form. Paths are relative to the source's configured root;
the host adds the mount prefix and refuses traversal.

`list` accepts the original array of `{ path, type, sha? }` entries, or the paged extension:

```json
{
  "entries": [
    { "path": "reports/", "type": "dir" },
    { "path": "summary.pdf", "type": "file", "size": 1234 }
  ],
  "nextCursor": "opaque-provider-cursor"
}
```

Entry paths include the requested directory. Return direct children with `type: "file"` or
`"dir"`; an optional `updated` string supplies the date. Preserve the provider's pagination
token and return no cursor on the final page.

`get` returns `{ content, encoding: "base64", sha?, contentType? }`. Content must preserve the
original bytes, including binary files; do not decode it as text. Respect `maxBytes` while
reading the response. Return `{ tooLarge: true }` when that limit is exceeded, or `null` for a
missing file. The host independently checks the decoded byte count.

The GCS, S3 and Azure apps provide `storage-list` and `storage-get` actions as working examples.
GitHub's existing `blob-store@1` mapping works unchanged. Repository sync may additionally use
`headRef`, `put`, `delete`, `createRef` and `openPullRequest`; those are not required for Files.
