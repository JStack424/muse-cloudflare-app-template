import { expect, test } from "bun:test";
import { join } from "node:path";

test("feedback watcher selects at most ten urgent-first FIFO candidates", () => {
  const result = Bun.spawnSync(["python3", join(import.meta.dir, "feedback-candidate-selector.test.py")], {
    cwd: join(import.meta.dir, ".."),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
}, 30_000);
