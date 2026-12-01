// Bun build for the Cloudflare copy: bundling + Tailwind, no Hatch runtime.
import { rm, cp, mkdir } from "node:fs/promises";
import { basename } from "node:path";
import { existsSync } from "node:fs";
import tailwindPlugin from "bun-plugin-tailwind";

const ENTRY = "./client/index.html";
const OUTDIR = "./client/dist";

await rm(OUTDIR, { force: true, recursive: true });

const result = await Bun.build({
  entrypoints: [ENTRY],
  outdir: OUTDIR,
  minify: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [tailwindPlugin],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("buildClient() failed; see logged diagnostics");
}

const assetFiles = result.outputs.filter(o => o.kind === "asset").map(o => basename(o.path));
if (assetFiles.length > 0) {
  for (const output of result.outputs) {
    if (!/\.(js|css|html)$/.test(output.path)) continue;
    let text = await output.text();
    let changed = false;
    for (const name of assetFiles) {
      const bare = `./${name}`;
      if (text.includes(bare)) {
        text = text.split(bare).join(`./assets/${name}`);
        changed = true;
      }
    }
    if (changed) await Bun.write(output.path, text);
  }
}

// Copy static public assets (icons, manifest, favicon) into dist root
if (existsSync("./client/public")) {
  // Recursively copy everything from public into dist, preserving structure
  await cp("./client/public", OUTDIR, { recursive: true, force: true });
}
