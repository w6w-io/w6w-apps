import type { AppDefinition } from "@w6w/types";
import storageList from "./actions/storage-list.ts";
import storageGet from "./actions/storage-get.ts";
import bucketList from "./actions/bucket-list.ts";
import bucketCreate from "./actions/bucket-create.ts";
import bucketDelete from "./actions/bucket-delete.ts";
import objectList from "./actions/object-list.ts";
import objectGet from "./actions/object-get.ts";
import objectPut from "./actions/object-put.ts";
import objectDelete from "./actions/object-delete.ts";
import objectCopy from "./actions/object-copy.ts";
import objectHead from "./actions/object-head.ts";
import awsIam from "./auth/aws-iam.ts";
import service from "./health/service.ts";
import newBucket from "./triggers/new-bucket.ts";

export default {
  actions: [
    storageList,
    storageGet,
    bucketList,
    bucketCreate,
    bucketDelete,
    objectList,
    objectGet,
    objectPut,
    objectDelete,
    objectCopy,
    objectHead,
  ],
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
  }],
  auth: [awsIam],
  healthChecks: [service],
  triggers: [newBucket],
} satisfies AppDefinition;
