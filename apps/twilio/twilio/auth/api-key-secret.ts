import type { AuthDefinition } from "@w6w/types";
import { API_BASE } from "../lib/client.ts";

interface ApiKeyCredential {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
}

/**
 * A Twilio API key — Standard or Restricted — instead of the account's Auth Token. Twilio takes
 * HTTP Basic with the key's SID (`SK…`) as the username and its secret as the password. The
 * Account SID is still needed: every account-scoped URL is rooted at `/Accounts/{AccountSid}`,
 * so it is surfaced through `afterConnect` exactly as the Auth Token method does.
 *
 * A Restricted key may not be allowed to read the account resource the test probes. Twilio
 * answers 401 when the key itself is rejected and 403 when a valid key lacks a permission, so a
 * 403 still proves the key and secret are right.
 */
const apiKeySecret: AuthDefinition = {
  key: "api-key-secret",
  type: "basic",
  displayName: "API Key (SID + secret)",
  description:
    "Authenticate with a Twilio API key (Standard or Restricted), so the connection can be " +
    "limited to the permissions it needs and revoked on its own.",
  fields: [
    {
      key: "accountSid",
      label: "Account SID",
      type: "string",
      required: true,
      hint: "Twilio Console → Account Info → Account SID (starts with `AC`).",
    },
    {
      key: "apiKeySid",
      label: "API Key SID",
      type: "string",
      required: true,
      hint: "Twilio Console → API keys & tokens → API keys → the key's SID (starts with `SK`).",
    },
    {
      key: "apiKeySecret",
      label: "API Key Secret",
      type: "secret",
      required: true,
      hint: "Shown once, when the key is created. Create a new key if you no longer have it.",
    },
  ],

  sign({ request, credential }) {
    const { apiKeySid, apiKeySecret } = credential as unknown as ApiKeyCredential;
    request.headers["authorization"] = `Basic ${btoa(`${apiKeySid}:${apiKeySecret}`)}`;
    return request;
  },

  async test({ credential }, ctx) {
    const { accountSid, apiKeySid, apiKeySecret } = credential as unknown as ApiKeyCredential;
    const res = await ctx.fetch(`${API_BASE}/Accounts/${accountSid}.json`, {
      headers: { authorization: `Basic ${btoa(`${apiKeySid}:${apiKeySecret}`)}` },
    });
    if (res.ok) return { ok: true };
    if (res.status === 403) {
      return {
        ok: true,
        message: "Key accepted. It is restricted and can't read account details, which is fine.",
      };
    }
    if (res.status === 401) {
      return {
        ok: false,
        message:
          "Twilio rejected the API key: check the Key SID and secret, and that the key was " +
          "created under this Account SID.",
      };
    }
    return { ok: false, message: `Twilio returned ${res.status}` };
  },

  afterConnect({ credential }) {
    const { accountSid } = credential as unknown as ApiKeyCredential;
    return { accountSid };
  },
};

export default apiKeySecret;
