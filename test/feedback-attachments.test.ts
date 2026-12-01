import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import worker, { FEEDBACK_ATTACHMENT_MAX_BYTES } from "../worker/src/index";

class FakeR2 {
  objects = new Map<string, { bytes: ArrayBuffer; options: unknown }>();
  async put(key: string, value: ArrayBuffer, options?: unknown) {
    this.objects.set(key, { bytes: value.slice(0), options });
    return {};
  }
  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }
  clear() { this.objects.clear(); }
}

const attachments = new FakeR2();
const appSlug = JSON.parse(readFileSync(new URL("../app.config.json", import.meta.url), "utf8")).slug as string;
const attachmentBucket = `${appSlug}-feedback-attachments`;
const env = () => ({
  APP_KEYS: '{"owner-key":"owner","friend":"partner"}',
  FEEDBACK_ATTACHMENTS: attachments as any,
  ASSETS: { fetch: async () => new Response("not found", { status: 404 }) },
});

function upload(key: string | null, body: BodyInit = new Blob(["pdf bytes"], { type: "application/pdf" }), extra: Record<string, string> = {}) {
  const headers: Record<string, string> = {
    "content-type": "application/pdf",
    "x-file-name": encodeURIComponent("reference résumé.pdf"),
    "cf-connecting-ip": `192.0.2.${Math.floor(Math.random() * 200) + 1}`,
    ...extra,
  };
  if (key) headers["x-app-key"] = key;
  const request = new Request("https://app-template.test/feedback-attachments", { method: "POST", headers, body });
  // Browser shims may strip caller-provided Content-Length. Preserve the
  // declared transport value through a narrow request facade for this guard.
  const declared = extra["content-length"];
  if (!declared || request.headers.get("content-length") === declared) return worker.fetch(request, env() as any);
  const guardedHeaders = new Proxy(request.headers, {
    get(target, property) {
      if (property === "get") return (name: string) => name.toLowerCase() === "content-length" ? declared : target.get(name);
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const guardedRequest = new Proxy(request, {
    get(target, property) {
      if (property === "headers") return guardedHeaders;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return worker.fetch(guardedRequest as Request, env() as any);
}

beforeEach(() => attachments.clear());

describe("private wand attachments", () => {
  test("the template and bootstrap provision one dedicated bucket per app", () => {
    const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
    const bootstrap = readFileSync(new URL("../scripts/bootstrap.sh", import.meta.url), "utf8");
    expect(wrangler).toContain('binding = "FEEDBACK_ATTACHMENTS"');
    expect(wrangler).toContain(`bucket_name = "${attachmentBucket}"`);
    expect(bootstrap).toContain('R2_BUCKET="${SLUG}-feedback-attachments"');
    expect(bootstrap).toContain('wrangler r2 bucket create "$R2_BUCKET"');
  });

  test("requires an authenticated app identity", async () => {
    expect((await upload(null)).status).toBe(403);
    expect((await upload("wrong")).status).toBe(403);
    expect(attachments.objects.size).toBe(0);
  });

  test("stores arbitrary bytes in the app-specific private bucket", async () => {
    const response = await upload("owner-key");
    expect(response.status).toBe(200);
    const body: any = await response.json();
    expect(body.data.name).toBe("reference résumé.pdf");
    expect(body.data.type).toBe("application/pdf");
    expect(body.data.size).toBe(9);
    expect(body.data.key).toMatch(/^feedback\/owner\/\d{4}-\d{2}-\d{2}\//);
    expect(body.data.uri).toBe(`r2://${attachmentBucket}/${body.data.key}`);
    expect(attachments.objects.has(body.data.key)).toBe(true);
  });

  test("rejects files over the authoritative 50 MB limit before reading", async () => {
    const response = await upload("owner-key", new Blob(["x"]), {
      "content-length": String(FEEDBACK_ATTACHMENT_MAX_BYTES + 1),
    });
    expect(response.status).toBe(413);
    expect(attachments.objects.size).toBe(0);
  });

  test("discards only partial uploads owned by the requester", async () => {
    const uploaded: any = await (await upload("owner-key")).json();
    const response = await worker.fetch(new Request("https://app-template.test/actions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-key": "owner-key", "cf-connecting-ip": "192.0.2.250" },
      body: JSON.stringify({
        action: "discardFeedbackAttachments",
        args: { keys: [uploaded.data.key, "feedback/partner/not-ours"] },
      }),
    }), env() as any);
    expect(response.status).toBe(200);
    expect((await response.json() as any).data.deleted).toBe(1);
    expect(attachments.objects.size).toBe(0);
  });
});
