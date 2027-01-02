/**
 * Project version shared by every manifest, and the local retention of installers.
 *
 *   bun scripts/release-version.ts check [<tag>]   fail unless manifests agree and the version is unreleased
 *   bun scripts/release-version.ts bump [patch|minor|major|<x.y.z>]   write the next version (no commit)
 *   bun scripts/release-version.ts prune [--dry-run]   keep only the newest .exe + .msi and drop stale outputs
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const WORKSPACES = [
  "apps/tauri-desktop",
  "packages/server",
  "packages/client",
  "packages/contracts",
  "packages/core",
];
const JSON_FILES = [
  "package.json",
  ...WORKSPACES.map((dir) => `${dir}/package.json`),
  "apps/tauri-desktop/src-tauri/tauri.conf.json",
];
const CRATES = ["afklivedesk-native", "afklivedesk-tauri-desktop"];

/** Every file that carries the project version, relative to the repository root. */
export const VERSION_FILES: ReadonlyArray<string> = [...JSON_FILES, "bun.lock", "Cargo.toml", "Cargo.lock"];

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const TAG_VERSION = /^(?:canary|stable)-\d{8}-(\d+)-(\d+)-(\d+)(?:-[a-z0-9-]+)?-\d{4}$/;

const parse = (version: string): [number, number, number] => {
  const match = SEMVER.exec(version);
  if (!match) throw new Error(`Invalid version "${version}". Expected <major>.<minor>.<patch>.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

export const compareVersions = (a: string, b: string): number => {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** The version embedded in a release tag such as `canary-20270102-2-1-2-abc1234-0930`. */
export const versionFromTag = (tag: string): string | undefined => {
  const match = TAG_VERSION.exec(tag);
  return match ? `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}` : undefined;
};

const highest = (versions: ReadonlyArray<string>): string | undefined =>
  versions.toSorted(compareVersions).at(-1);

const releasedVersions = (tags: ReadonlyArray<string>): Array<string> =>
  tags.flatMap((tag) => versionFromTag(tag) ?? []);

/** Next version after both the current one and every released one. */
export const nextVersion = (current: string, bump = "patch", tags: ReadonlyArray<string> = []): string => {
  const base = highest([current, ...releasedVersions(tags)]) ?? current;
  const [major, minor, patch] = parse(base);
  let next: string;
  if (bump === "patch") next = `${major}.${minor}.${patch + 1}`;
  else if (bump === "minor") next = `${major}.${minor + 1}.0`;
  else if (bump === "major") next = `${major + 1}.0.0`;
  else {
    parse(bump);
    if (compareVersions(bump, base) <= 0) throw new Error(`Version ${bump} must be greater than ${base}.`);
    next = bump;
  }
  const [nextMajor, nextMinor, nextPatch] = parse(next);
  if (nextMajor > 255 || nextMinor > 255 || nextPatch > 65535) {
    throw new Error(`Version ${next} exceeds the MSI limits (255.255.65535).`);
  }
  return next;
};

/**
 * Version a release run publishes. An explicit version equal to the current one is kept when it was
 * prepared with `version:bump` and is newer than every release.
 */
export const releaseVersion = (current: string, bump = "patch", tags: ReadonlyArray<string> = []): string => {
  if (bump === current) {
    const previous = highest(releasedVersions(tags));
    if (previous === undefined || compareVersions(current, previous) > 0) return current;
  }
  return nextVersion(current, bump, tags);
};

type Slot = { readonly file: string; readonly label: string; readonly pattern: RegExp };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

const SLOTS: ReadonlyArray<Slot> = [
  ...JSON_FILES.map((file) => ({ file, label: file, pattern: /(^ {2}"version":\s*")([^"]+)(")/m })),
  ...WORKSPACES.map((dir) => ({
    file: "bun.lock",
    label: `bun.lock (${dir})`,
    pattern: new RegExp(`("${escape(dir)}": \\{\\s*"name": "[^"]+",\\s*"version": ")([^"]+)(")`),
  })),
  {
    file: "Cargo.toml",
    label: "Cargo.toml",
    pattern: /(\[workspace\.package\][^[]*?^version = ")([^"]+)(")/m,
  },
  ...CRATES.map((name) => ({
    file: "Cargo.lock",
    label: `Cargo.lock (${name})`,
    pattern: new RegExp(`(^name = "${name}"\\r?\\nversion = ")([^"]+)(")`, "m"),
  })),
];

const read = (root: string, file: string) => readFileSync(join(root, file), "utf8");

/** The version found in each manifest. Throws when one has no version where expected. */
export const readVersions = (root = REPO_ROOT): Array<{ label: string; version: string }> =>
  SLOTS.map(({ file, label, pattern }) => {
    const version = pattern.exec(read(root, file))?.[2];
    if (version === undefined) throw new Error(`No project version found in ${label}.`);
    return { label, version };
  });

export const currentVersion = (root = REPO_ROOT): string => {
  const version = SLOTS[0]!.pattern.exec(read(root, "package.json"))?.[2];
  if (version === undefined) throw new Error("No version found in package.json.");
  parse(version);
  return version;
};

/** Writes `version` everywhere. Every file is checked before the first one is written. */
export const writeVersion = (version: string, root = REPO_ROOT): void => {
  parse(version);
  readVersions(root);
  const contents = new Map<string, string>();
  for (const { file, pattern } of SLOTS) {
    const text = contents.get(file) ?? read(root, file);
    contents.set(
      file,
      text.replace(pattern, (_all, before: string, _old: string, after: string) => before + version + after),
    );
  }
  for (const [file, text] of contents) writeFileSync(join(root, file), text, "utf8");
};

/** Fails unless all manifests agree, the tag carries that version and no other release used it. */
export const checkRelease = (tags: ReadonlyArray<string>, tag?: string, root = REPO_ROOT): string => {
  const version = currentVersion(root);
  const drifted = readVersions(root).filter((entry) => entry.version !== version);
  if (drifted.length > 0) {
    throw new Error(
      `Versions differ from ${version}: ${drifted.map((e) => `${e.label}=${e.version}`).join(", ")}.`,
    );
  }
  if (tag !== undefined && versionFromTag(tag) !== version) {
    throw new Error(`Tag ${tag} must start its slug with ${version.replaceAll(".", "-")}.`);
  }
  const previous = highest(releasedVersions(tags.filter((other) => other !== tag)));
  if (previous !== undefined && compareVersions(version, previous) <= 0) {
    throw new Error(
      `Version ${version} is not newer than the released ${previous}. ` +
        "Use `bun run release:canary` / `bun run release:stable`, or commit `bun run version:bump` first.",
    );
  }
  return version;
};

// ---- installer retention ----

const TARGET_DIRS = ["target", "apps/tauri-desktop/src-tauri/target"];
const KINDS = [
  { dir: "nsis", suffix: "-setup.exe" },
  { dir: "msi", suffix: ".msi" },
];
/** Outputs of the former project name and of the removed native desktop app. */
const OBSOLETE = /^(?:lib)?(?:tiklive[-_]|afklivedesk[-_]native[-_]desktop)/;

const entries = (dir: string): Array<string> => (existsSync(dir) ? readdirSync(dir) : []);
const mtime = (path: string) => statSync(path).mtimeMs;

const installersOf = (root: string, kind: (typeof KINDS)[number]): Array<string> =>
  TARGET_DIRS.flatMap((target) => {
    const dir = join(root, target, "release", "bundle", kind.dir);
    return entries(dir)
      .filter((name) => name.toLowerCase().endsWith(kind.suffix))
      .map((name) => join(dir, name));
  }).toSorted((a, b) => mtime(b) - mtime(a));

/** The newest .exe and .msi built for `version` since `since`. */
export const findInstallers = (version: string, since = 0, root = REPO_ROOT): Array<string> =>
  KINDS.flatMap((kind) => {
    const found = installersOf(root, kind).find(
      (path) => basename(path).includes(`_${version}_`) && mtime(path) >= since,
    );
    return found === undefined ? [] : [found];
  });

export type PrunePlan = { readonly keep: Array<string>; readonly remove: Array<string> };

/**
 * With `keep`, those installers stay. Without it, the newest of each kind stays.
 * `builtAt` is when the build that produced them started: standalone binaries older than that are stale.
 */
export const planPrune = (
  root = REPO_ROOT,
  options: { readonly keep?: ReadonlyArray<string>; readonly builtAt?: number } = {},
): PrunePlan => {
  const keep: Array<string> = [];
  const remove: Array<string> = [];
  for (const kind of KINDS) {
    const all = installersOf(root, kind);
    const kept = options.keep ? all.find((path) => options.keep?.includes(path)) : all[0];
    if (kept !== undefined) keep.push(kept);
    remove.push(...all.filter((path) => path !== kept));
  }
  for (const target of TARGET_DIRS) {
    for (const profile of ["release", "debug"]) {
      const dir = join(root, target, profile);
      remove.push(
        ...entries(dir)
          .filter((name) => OBSOLETE.test(name))
          .map((name) => join(dir, name)),
      );
    }
    const release = join(root, target, "release");
    // Tauri regenerates these intermediates on every build.
    for (const path of [join(root, target, "installer-stage"), join(release, "nsis"), join(release, "wix")]) {
      if (existsSync(path)) remove.push(path);
    }
    const sums = join(release, "SHA256SUMS.txt");
    if (existsSync(sums)) remove.push(sums);
  }
  const bin = join(root, "dist", "bin");
  for (const name of entries(bin)) {
    const path = join(bin, name);
    const stale = options.builtAt !== undefined && mtime(path) < options.builtAt;
    if (OBSOLETE.test(name) || stale) remove.push(path);
  }
  const sidecars = join(root, "apps", "tauri-desktop", "src-tauri", "binaries");
  remove.push(
    ...entries(sidecars)
      .filter((name) => OBSOLETE.test(name))
      .map((name) => join(sidecars, name)),
  );
  return { keep, remove };
};

export const describePrune = (plan: PrunePlan, root = REPO_ROOT, dryRun = false): void => {
  for (const path of plan.keep) console.log(`  keep    ${relative(root, path)}`);
  for (const path of plan.remove)
    console.log(`  ${dryRun ? "would delete" : "delete"}  ${relative(root, path)}`);
  if (plan.remove.length === 0) console.log("  nothing to delete");
};

/** Deletes the planned paths. A locked file only warns, so a finished build is never lost to cleanup. */
export const applyPrune = (plan: PrunePlan): void => {
  for (const path of plan.remove) {
    try {
      rmSync(path, { recursive: !lstatSync(path).isSymbolicLink(), force: true });
    } catch (error) {
      console.warn(`  could not delete ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
};

const gitTags = (): Array<string> =>
  execFileSync("git", ["tag", "--list"], { cwd: REPO_ROOT, encoding: "utf8" }).split(/\r?\n/).filter(Boolean);

function main(args: ReadonlyArray<string>): void {
  const [command, arg] = args;
  if (command === "check") {
    console.log(`Version ${checkRelease(gitTags(), arg)} is ready to release.`);
  } else if (command === "bump") {
    const from = currentVersion();
    const to = nextVersion(from, arg ?? "patch", gitTags());
    writeVersion(to);
    console.log(`Version ${from} -> ${to}`);
  } else if (command === "prune") {
    const dryRun = arg === "--dry-run";
    const plan = planPrune();
    describePrune(plan, REPO_ROOT, dryRun);
    if (!dryRun) applyPrune(plan);
  } else {
    throw new Error(
      "Usage: bun scripts/release-version.ts check [<tag>] | bump [patch|minor|major|<x.y.z>] | prune [--dry-run]",
    );
  }
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
