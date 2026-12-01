import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";

const root = resolve(import.meta.dir, "..");
const script = join(root, "scripts/install-app-icon.mjs");
const scratch: string[] = [];
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "app-icon-"));
  scratch.push(dir);
  mkdirSync(join(dir, "client/icons"), { recursive: true });
  mkdirSync(join(dir, "client/public/icons"), { recursive: true });
  return dir;
}

async function run(args: string[], cwd: string) {
  const proc = Bun.spawn(["bun", script, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${stdout}${stderr}`);
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("new app icon installer", () => {
  test("creates a slug-specific complete icon set in every source location", async () => {
    const dir = fixture();
    await run(["--slug", "garden-journal", "--title", "Garden Journal"], dir);

    const expected = new Map([
      ["icon-512.png", 512],
      ["icon-192.png", 192],
      ["apple-touch-icon.png", 180],
      ["favicon-32.png", 32],
      ["favicon-16.png", 16],
      ["favicon.ico", 32],
    ]);
    for (const [name, size] of expected) {
      const primary = join(dir, "client/icons", name);
      const published = join(dir, "client/public/icons", name);
      expect(hash(primary)).toBe(hash(published));
      const metadata = await sharp(primary).metadata();
      expect([metadata.width, metadata.height, metadata.format]).toEqual([size, size, "png"]);
    }
    expect(hash(join(dir, "client/favicon.ico"))).toBe(hash(join(dir, "client/icons/favicon.ico")));
    expect(hash(join(dir, "client/public/favicon.ico"))).toBe(hash(join(dir, "client/icons/favicon.ico")));
    expect(JSON.parse(readFileSync(join(dir, "client/icons/app-icon.json"), "utf8"))).toMatchObject({
      slug: "garden-journal",
      title: "Garden Journal",
      source: "deterministic-fallback",
    });

    const other = fixture();
    await run(["--slug", "meal-map", "--title", "Meal Map"], other);
    expect(hash(join(dir, "client/icons/icon-512.png"))).not.toBe(hash(join(other, "client/icons/icon-512.png")));
    expect(hash(join(dir, "client/icons/icon-512.png"))).not.toBe(hash(join(root, "client/icons/icon-512.png")));
  });

  test("installs generated source art and verifies ownership", async () => {
    const dir = fixture();
    const source = join(dir, "source.png");
    await sharp({ create: { width: 640, height: 480, channels: 4, background: "#3a78ff" } }).png().toFile(source);
    await run(["--source", source, "--slug", "blue-app", "--title", "Blue App"], dir);
    await run(["--verify", "--slug", "blue-app"], dir);
    const marker = JSON.parse(readFileSync(join(dir, "client/icons/app-icon.json"), "utf8"));
    expect(marker.source).toBe("generated");
    await expect(run(["--verify", "--slug", "other-app"], dir)).rejects.toThrow("icon belongs to blue-app");
  });

  test("installs the app-specific icon before bootstrap testing and deployment", () => {
    const bootstrap = readFileSync(join(root, "scripts/bootstrap.sh"), "utf8");
    const install = bootstrap.indexOf("install-app-icon.mjs --slug");
    expect(install).toBeGreaterThan(bootstrap.indexOf("bun install"));
    expect(install).toBeLessThan(bootstrap.indexOf("npx tsc --noEmit"));
  });

});
