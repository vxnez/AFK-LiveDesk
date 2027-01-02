import { afterEach, describe, expect, it } from "@effect/vitest";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyPrune,
  checkRelease,
  currentVersion,
  findInstallers,
  nextVersion,
  planPrune,
  readVersions,
  releaseVersion,
  VERSION_FILES,
  writeVersion,
} from "../../../../scripts/release-version.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const dirs: Array<string> = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "afk-release-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const manifests = () => {
  const dir = tempDir();
  for (const file of VERSION_FILES) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    copyFileSync(join(repo, file), join(dir, file));
  }
  return dir;
};

const touch = (root: string, file: string, age = 0) => {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "x");
  const time = new Date(Date.now() - age * 1000);
  utimesSync(path, time, time);
  return path;
};

describe("release version", () => {
  it("bumps from the highest known version", () => {
    expect(nextVersion("2.1.1")).toBe("2.1.2");
    expect(nextVersion("2.1.1", "minor")).toBe("2.2.0");
    expect(nextVersion("2.1.1", "major")).toBe("3.0.0");
    expect(nextVersion("2.1.1", "2.5.0")).toBe("2.5.0");
    expect(nextVersion("2.1.1", "patch", ["canary-20270102-2-1-9-abc-1200", "v9.0.0"])).toBe("2.1.10");
    expect(() => nextVersion("2.1.1", "2.1.1")).toThrow();
    expect(() => nextVersion("2.1.1", "nope")).toThrow();
  });

  it("keeps a prepared version only when asked for and never released", () => {
    const released = ["canary-20270102-2-1-1-abc-1200"];
    expect(releaseVersion("3.0.0", "3.0.0", released)).toBe("3.0.0");
    expect(releaseVersion("3.0.0", "patch", released)).toBe("3.0.1");
    expect(() => releaseVersion("2.1.1", "2.1.1", released)).toThrow();
  });

  it("writes the same version to every manifest and leaves dependencies alone", () => {
    const dir = manifests();
    const lock = readFileSync(join(dir, "Cargo.lock"), "utf8");
    writeVersion("200.1.2", dir);
    expect(new Set(readVersions(dir).map((entry) => entry.version))).toEqual(new Set(["200.1.2"]));
    const after = readFileSync(join(dir, "Cargo.lock"), "utf8");
    expect(after.split('"200.1.2"').length - 1).toBe(2);
    expect(after.split("\n").length).toBe(lock.split("\n").length);
  });

  it("refuses a reused version, a mismatched tag and drifted manifests", () => {
    const dir = manifests();
    writeVersion("2.1.2", dir);
    const old = "canary-20270101-2-1-1-f5b80f0-2231";
    const tag = "stable-20270102-2-1-2-abc1234-0900";
    expect(checkRelease([old, tag], tag, dir)).toBe("2.1.2");
    expect(() => checkRelease([old, tag], undefined, dir)).toThrow(/not newer/);
    expect(() => checkRelease([old], "stable-20270102-custom-0900", dir)).toThrow(/slug/);
    const pkg = join(dir, "package.json");
    writeFileSync(pkg, readFileSync(pkg, "utf8").replace("2.1.2", "2.1.3"));
    expect(currentVersion(dir)).toBe("2.1.3");
    expect(() => checkRelease([], undefined, dir)).toThrow(/differ/);
  });
});

describe("installer retention", () => {
  const bundle = "target/release/bundle";

  it("keeps only the newest .exe and .msi and removes stale outputs", () => {
    const dir = tempDir();
    const exe = touch(dir, `${bundle}/nsis/App_2.1.2_x64-setup.exe`);
    const msi = touch(dir, `${bundle}/msi/App_2.1.2_x64_en-US.msi`);
    const gone = [
      touch(dir, `${bundle}/nsis/App_2.1.1_x64-setup.exe`, 100),
      touch(dir, `apps/tauri-desktop/src-tauri/${bundle}/msi/App_2.1.1_x64_en-US.msi`, 100),
      touch(dir, "target/release/tiklive-server.exe"),
      touch(dir, "target/release/wix/x64/main.wxs"),
      touch(dir, "target/installer-stage/a.exe"),
      touch(dir, "dist/bin/afklivedesk-linux-x64", 100),
    ];
    const kept = [
      exe,
      msi,
      touch(dir, "target/release/afklivedesk-tauri-desktop.exe"),
      touch(dir, "dist/bin/afklivedesk-windows-x64.exe"),
      touch(dir, "dist/context/notes.md", 100),
      touch(dir, "packages/server/vendor/piper.exe", 100),
    ];
    const builtAt = Date.now() - 50_000;
    expect(findInstallers("2.1.2", builtAt, dir)).toEqual([exe, msi]);
    expect(findInstallers("2.1.1", builtAt, dir)).toEqual([]);
    expect(planPrune(dir).keep.map((path) => basename(path))).toEqual([basename(exe), basename(msi)]);
    applyPrune(planPrune(dir, { keep: [exe, msi], builtAt }));
    for (const path of gone) expect(existsSync(path), path).toBe(false);
    for (const path of kept) expect(existsSync(path), path).toBe(true);
  });
});
