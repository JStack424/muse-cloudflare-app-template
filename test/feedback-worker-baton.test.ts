import { expect, test } from "bun:test";
import { join } from "node:path";

test("worker baton checkpoints, detects death, and hands release to a fresh worker", () => {
  const result = Bun.spawnSync(["bash", join(import.meta.dir, "feedback-worker-baton.test.sh")], {
    cwd: join(import.meta.dir, ".."),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
}, 120_000);
