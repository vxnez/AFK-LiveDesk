/**
 * Drops Piper/espeak files the bundled `es_MX-claude-high` voice does not load.
 *
 * The vendor zip is restored at pack time and is not in Git. Run this after the
 * restore and before `tauri build`. It keeps the Spanish dictionaries and the
 * `es` / `es-419` language files that synthesis was verified against, plus the
 * shared phoneme tables. Other language dictionaries, unused language trees and
 * `libtashkeel_model.ort` (Arabic diacritics) are removed.
 *
 * Voices the user adds later that need another language have to restore those
 * dictionaries from the original vendor zip. `piper.exe` and the Spanish ONNX
 * model are never deleted.
 *
 * Usage: bun scripts/prune-piper-es-mx.ts [vendorDir]
 */
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const KEEP_DICTS = new Set(["es_dict"]);
const KEEP_LANG = new Set(["lang/roa/es", "lang/roa/es-419"]);

const vendorDir = resolve(process.argv[2] ?? join(import.meta.dir, "..", "packages", "server", "vendor"));
const espeakDir = join(vendorDir, "piper", "piper", "espeak-ng-data");
const tashkeel = join(vendorDir, "piper", "piper", "libtashkeel_model.ort");

if (!existsSync(espeakDir)) {
  console.log(`prune-piper-es-mx: no espeak data at ${espeakDir}; nothing to prune`);
  process.exit(0);
}

const esDict = join(espeakDir, "es_dict");
if (!existsSync(esDict)) {
  console.error(`prune-piper-es-mx: ${esDict} is missing; refusing to prune`);
  process.exit(1);
}

let removedFiles = 0;
let removedBytes = 0;

const removePath = (path: string) => {
  if (!existsSync(path)) return;
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) removePath(join(path, entry));
    rmSync(path, { recursive: true, force: true });
    return;
  }
  removedFiles += 1;
  removedBytes += stat.size;
  rmSync(path, { force: true });
};

for (const name of readdirSync(espeakDir)) {
  if (name.endsWith("_dict") && !KEEP_DICTS.has(name)) removePath(join(espeakDir, name));
}

const langRoot = join(espeakDir, "lang");
const walkLang = (dir: string, prefix: string) => {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = `${prefix}/${name}`;
    if (statSync(path).isDirectory()) {
      walkLang(path, rel);
      if (existsSync(path) && readdirSync(path).length === 0) rmSync(path, { recursive: true, force: true });
      continue;
    }
    if (!KEEP_LANG.has(rel)) removePath(path);
  }
};
walkLang(langRoot, "lang");

removePath(tashkeel);

if (!existsSync(esDict) || !existsSync(join(espeakDir, "lang", "roa", "es-419"))) {
  console.error("prune-piper-es-mx: Spanish espeak data was removed; aborting");
  process.exit(1);
}

console.log(`prune-piper-es-mx: removed ${removedFiles} files (${removedBytes} bytes) under ${vendorDir}`);
