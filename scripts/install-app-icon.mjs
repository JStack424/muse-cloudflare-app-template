#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";

const TARGETS = [
  ["icon-512.png", 512],
  ["icon-192.png", 192],
  ["apple-touch-icon.png", 180],
  ["favicon-32.png", 32],
  ["favicon-16.png", 16],
  ["favicon.ico", 32],
];

function option(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fallbackSvg(slug, title) {
  const bytes = createHash("sha256").update(`${slug}\0${title}`).digest();
  const hueA = bytes[0] / 255 * 360;
  const hueB = (hueA + 95 + bytes[1] / 255 * 90) % 360;
  const hueC = (hueA + 205 + bytes[2] / 255 * 70) % 360;
  const rotation = -24 + (bytes[3] / 255) * 48;
  const radius = 84 + (bytes[4] % 42);
  const offsetX = 194 + (bytes[5] % 125);
  const offsetY = 194 + (bytes[6] % 125);
  return Buffer.from(`
    <svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="hsl(${hueA.toFixed(1)} 72% 49%)"/>
          <stop offset="1" stop-color="hsl(${hueB.toFixed(1)} 74% 35%)"/>
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="112" fill="url(#bg)"/>
      <circle cx="${offsetX}" cy="${offsetY}" r="${radius}" fill="hsl(${hueC.toFixed(1)} 84% 68%)" opacity=".92"/>
      <rect x="151" y="151" width="210" height="210" rx="58" fill="none" stroke="white" stroke-width="38" opacity=".94" transform="rotate(${rotation.toFixed(1)} 256 256)"/>
      <circle cx="256" cy="256" r="34" fill="white"/>
    </svg>
  `);
}

async function imageBytes({ source, slug, title }) {
  if (source) return readFile(resolve(source));
  if (!slug || !title) throw new Error("fallback generation requires --slug and --title");
  return fallbackSvg(slug, title);
}

export async function installAppIcon({ source, slug, title, root = process.cwd() }) {
  const input = await imageBytes({ source, slug, title });
  const metadata = await sharp(input).metadata();
  if (!metadata.width || !metadata.height) throw new Error("icon source is not a readable image");
  if (metadata.width < 192 || metadata.height < 192) {
    throw new Error(`icon source is too small (${metadata.width}x${metadata.height}); minimum is 192x192`);
  }

  const sourceDirs = [resolve(root, "client/icons"), resolve(root, "client/public/icons")];
  await Promise.all(sourceDirs.map((dir) => mkdir(dir, { recursive: true })));

  for (const [name, size] of TARGETS) {
    const rendered = await sharp(input)
      .resize(size, size, { fit: "cover", position: "centre" })
      .png({ compressionLevel: 9 })
      .toBuffer();
    for (const dir of sourceDirs) await writeFile(resolve(dir, name), rendered);
    if (name === "favicon.ico") {
      await writeFile(resolve(root, "client/favicon.ico"), rendered);
      await writeFile(resolve(root, "client/public/favicon.ico"), rendered);
    }
  }

  const marker = {
    slug: slug || null,
    title: title || null,
    source: source ? "generated" : "deterministic-fallback",
    sourceSha256: createHash("sha256").update(input).digest("hex"),
  };
  await writeFile(resolve(root, "client/icons/app-icon.json"), `${JSON.stringify(marker, null, 2)}\n`);
  return verifyAppIcon({ slug, root });
}

export async function verifyAppIcon({ slug, root = process.cwd() }) {
  const marker = JSON.parse(await readFile(resolve(root, "client/icons/app-icon.json"), "utf8"));
  if (slug && marker.slug !== slug) throw new Error(`icon belongs to ${marker.slug || "an unknown app"}, not ${slug}`);

  for (const [name, size] of TARGETS) {
    const primary = await readFile(resolve(root, "client/icons", name));
    const published = await readFile(resolve(root, "client/public/icons", name));
    if (!primary.equals(published)) throw new Error(`${name} differs between icon source directories`);
    const metadata = await sharp(primary).metadata();
    if (metadata.format !== "png" || metadata.width !== size || metadata.height !== size) {
      throw new Error(`${name} must be a ${size}x${size} PNG`);
    }
    if (name === "favicon.ico") {
      const roots = await Promise.all([
        readFile(resolve(root, "client/favicon.ico")),
        readFile(resolve(root, "client/public/favicon.ico")),
      ]);
      if (roots.some((value) => !value.equals(primary))) throw new Error("root favicon copies are not synchronized");
    }
  }
  return marker;
}

async function main() {
  const slug = option("--slug");
  const title = option("--title");
  const source = option("--source");
  const verifyOnly = process.argv.includes("--verify");
  const marker = verifyOnly
    ? await verifyAppIcon({ slug })
    : await installAppIcon({ source, slug, title });
  console.log(`✓ app icon ${verifyOnly ? "verified" : "installed"} (${marker.source})`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`app icon failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
