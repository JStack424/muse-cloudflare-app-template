import { expect, test } from "bun:test";
import { join } from "node:path";

test("watcher continues dead and handed-off workers on the next poll", () => {
  const result = Bun.spawnSync(["bash", join(import.meta.dir, "feedback-watcher-baton.test.sh")], {
    cwd: join(import.meta.dir, ".."),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
}, 120_000);
