/**
 * Copies the bundled copy-only `ffmpeg.exe` over `packages/server/vendor/ffmpeg.exe`
 * after the vendor zip is restored. The relay looks next to the app first, then
 * `vendor/ffmpeg.exe`. Shipping the smaller binary in both places keeps one copy
 * path and drops the 231 MB full build from the installer.
 *
 * A Git LFS pointer is ignored: without `git lfs pull` the resource file is not a
 * PE image, and the vendor binary stays in place.
 *
 * Run: bun scripts/stage-copy-ffmpeg.ts
 */
import { copyFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundled = join(root, "apps", "tauri-desktop", "src-tauri", "resources", "ffmpeg.exe");
const vendorDir = join(root, "packages", "server", "vendor");
const vendor = join(vendorDir, "ffmpeg.exe");

function isPeImage(path: string): boolean {
  if (!existsSync(path)) return false;
  const size = statSync(path).size;
  // The previous floor in the relay is a PE32+ header. A real copy-only build is larger
  // than a Git LFS pointer (~130 bytes) and smaller than the old 231 MB full build.
  if (size < 64 + 4 + 20 + 0xf0) return false;
  const fd = openSync(path, "r");
  try {
    const header = Buffer.alloc(2);
    readSync(fd, header, 0, 2, 0);
    return header[0] === 0x4d && header[1] === 0x5a;
  } finally {
    closeSync(fd);
  }
}

if (!isPeImage(bundled)) {
  console.log("stage-copy-ffmpeg: bundled ffmpeg.exe is missing or not a PE image; vendor copy unchanged.");
  process.exit(0);
}

mkdirSync(vendorDir, { recursive: true });
copyFileSync(bundled, vendor);
const size = statSync(vendor).size;
console.log(`stage-copy-ffmpeg: vendor/ffmpeg.exe (${size} bytes) from the bundled copy-only build.`);
