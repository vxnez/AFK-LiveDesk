#!/usr/bin/env bun
/**
 * Release Channel Management Script
 *
 * Manages the dual-channel workflow between `canary` (Development) and `main` (Stable).
 * Publishing Windows installers (NSIS .exe / MSI .msi) to GitHub Releases is OPTIONAL and
 * only runs when `--release` is passed explicitly. Code always syncs; binaries never enter Git.
 *
 * Release tags follow `<channel>-<YYYYMMDD>-<update-slug>-<HHMM>` in local time.
 * The default update slug is `<package-version>-<short-commit>` (for example
 * `1-2-0-c315985`); pass `--slug <slug>` to replace the commit part with a lowercase slug.
 *
 * Every run that publishes installers (`--release`, or `--tag`, which starts the CI release)
 * bumps the project version in all manifests and commits it on canary first.
 *
 * Usage:
 *   bun scripts/release-channel.ts sync:canary
 *   bun scripts/release-channel.ts sync:canary --release
 *   bun scripts/release-channel.ts promote:stable [--tag] [--message "release notes"]
 *   bun scripts/release-channel.ts promote:stable --tag --release
 *   bun scripts/release-channel.ts sync:canary --release --bump minor --dry-run
 */

import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  applyPrune,
  currentVersion,
  describePrune,
  findInstallers,
  planPrune,
  readVersions,
  releaseVersion,
  VERSION_FILES,
  writeVersion,
} from "./release-version.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const REMOTE_GITHUB = "origin";
const REMOTE_LOCAL = "local-audit";
const BRANCH_CANARY = "canary";
const BRANCH_MAIN = "main";
const BUN_PATH = process.execPath;

/** GitHub repo (owner/name) used for `gh release create --repo`. */
const GITHUB_REPO = "vxnez/AFK-LiveDesk";
const UPDATE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Run a bun script from package.json */
async function runBunScript(script: string): Promise<void> {
  console.log(`  > bun run ${script}`);
  const proc = Bun.spawnSync([BUN_PATH, "run", script], {
    cwd: REPO_ROOT,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`Bun script failed (exit ${proc.exitCode}): bun run ${script}`);
  }
}

/** Run a bun file directly (no package.json script entry needed). */
async function runBunFile(script: string, ...args: string[]): Promise<void> {
  console.log(`  > bun ${script} ${args.join(" ")}`);
  const proc = Bun.spawnSync([BUN_PATH, script, ...args], {
    cwd: REPO_ROOT,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`Bun script failed (exit ${proc.exitCode}): bun ${script} ${args.join(" ")}`);
  }
}

/** Run a git command capturing stdout/stderr. */
async function runGit(...args: string[]): Promise<string> {
  const cmd = ["git", ...args];
  const proc = Bun.spawnSync(cmd, {
    cwd: REPO_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const stderr = proc.stderr.toString();
    throw new Error(`git failed (exit ${proc.exitCode}): ${cmd.join(" ")}\n${stderr}`);
  }
  return proc.stdout.toString().trim();
}

/** Run a git command with visible output (for merge, push). */
async function runGitVisible(...args: string[]): Promise<void> {
  const cmd = ["git", ...args];
  const proc = Bun.spawnSync(cmd, {
    cwd: REPO_ROOT,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git failed (exit ${proc.exitCode}): ${cmd.join(" ")}`);
  }
}

async function getCurrentBranch(): Promise<string> {
  return runGit("branch", "--show-current");
}

async function hasUncommittedChanges(): Promise<boolean> {
  const status = await runGit("status", "--porcelain");
  return status.length > 0;
}

async function runValidation(): Promise<void> {
  console.log("Running validation (typecheck + test + test:node)...");
  await runBunScript("typecheck");
  await runBunScript("test");
  await runBunScript("test:node");
  console.log("All validations passed");
}

/** Pushes the branch and, when given, only that tag. Other local tags may be stale or conflict. */
async function pushToRemotes(branch: string, tag?: string): Promise<void> {
  const remotes = [REMOTE_GITHUB, REMOTE_LOCAL];
  for (const remote of remotes) {
    console.log(`Pushing ${branch}${tag ? ` and ${tag}` : ""} to ${remote}...`);
    const args = ["push", "--no-follow-tags", remote, branch];
    if (tag) args.push(`refs/tags/${tag}`);
    // A failed push stops the run before anything is built or published.
    await runGitVisible(...args);
  }
}

/** Stops before the bump when GitHub's `main` has commits the local one lacks, so its push would fail. */
async function assertMainUpToDate(): Promise<void> {
  const remote = (await runGit("ls-remote", REMOTE_GITHUB, `refs/heads/${BRANCH_MAIN}`)).split(/\s/)[0];
  if (!remote) return;
  await runGit("merge-base", "--is-ancestor", remote, BRANCH_MAIN).catch(() => {
    throw new Error(
      `${REMOTE_GITHUB}/${BRANCH_MAIN} (${remote.slice(0, 7)}) has commits missing from local ${BRANCH_MAIN}. ` +
        "Integrate them before promoting.",
    );
  });
}

/** Lowercases and collapses text into the contract's update-slug alphabet. */
export function slugifyUpdate(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
  if (!slug) throw new Error("update slug is empty after normalization");
  return slug;
}

/** Local date/time components for the release tag contract. */
export function tagTimestamp(date = new Date()): { date: string; time: string } {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return {
    date: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`,
    time: `${pad(date.getHours())}${pad(date.getMinutes())}`,
  };
}

export function contractTag(channel: "canary" | "stable", slug: string, date = new Date()): string {
  const normalized = slugifyUpdate(slug);
  if (!UPDATE_SLUG_RE.test(normalized)) {
    throw new Error(`update slug must match ${UPDATE_SLUG_RE.source}: ${slug}`);
  }
  const stamp = tagTimestamp(date);
  return `${channel}-${stamp.date}-${normalized}-${stamp.time}`;
}

/** `<version>-<commit>`, or `<version>-<custom slug>` so every tag records its version. */
export function updateSlug(version: string, commit: string, override?: string): string {
  const prefix = slugifyUpdate(version);
  if (override === undefined) return slugifyUpdate(`${prefix}-${commit}`);
  const custom = slugifyUpdate(override);
  return custom === prefix || custom.startsWith(`${prefix}-`) ? custom : `${prefix}-${custom}`;
}

async function resolveUpdateSlug(override?: string): Promise<string> {
  const commit = await runGit("rev-parse", "--short", "HEAD").catch(() => "unknown");
  return updateSlug(currentVersion(REPO_ROOT), commit, override);
}

/** Local tags plus those on GitHub, so a version released elsewhere is never reused. */
async function knownTags(): Promise<string[]> {
  const local = (await runGit("tag", "--list")).split(/\r?\n/);
  const remote = await runGit("ls-remote", "--tags", "--refs", REMOTE_GITHUB).catch(() => {
    console.warn(`Could not list tags on ${REMOTE_GITHUB}; using local tags only.`);
    return "";
  });
  const names = remote.split(/\r?\n/).map((line) => line.split("refs/tags/")[1] ?? "");
  return [...local, ...names].filter(Boolean);
}

async function plannedBump(bump: string): Promise<{ from: string; to: string }> {
  readVersions(REPO_ROOT);
  const from = currentVersion(REPO_ROOT);
  return { from, to: releaseVersion(from, bump, await knownTags()) };
}

/** Bumps the version in every manifest and commits only those files on canary. */
async function commitBump(bump: string): Promise<string> {
  const { from, to } = await plannedBump(bump);
  const dirty = await runGit("status", "--porcelain", "--", ...VERSION_FILES);
  if (dirty) throw new Error(`Commit or stash the changes in these version files first:\n${dirty}`);
  if (from === to) {
    console.log(`Version ${to} is already set and unreleased; keeping it.`);
    return to;
  }
  console.log(`Bumping version ${from} -> ${to}...`);
  writeVersion(to, REPO_ROOT);
  try {
    await runGit("commit", "-m", `chore(release): bump version to ${to}`, "--", ...VERSION_FILES);
  } catch (error) {
    await runGit("checkout", "HEAD", "--", ...VERSION_FILES);
    throw error;
  }
  return to;
}

/**
 * Spawn `gh` defensively. Returns null when the binary is not present (ENOENT)
 * so callers can degrade gracefully instead of crashing the release flow.
 */
function tryGh(args: string[], capture = false): { exitCode: number; stdout: string } | null {
  try {
    const proc = Bun.spawnSync(["gh", ...args], {
      cwd: REPO_ROOT,
      stdout: capture ? "pipe" : "inherit",
      stderr: capture ? "pipe" : "inherit",
    });
    return { exitCode: proc.exitCode, stdout: capture ? proc.stdout.toString() : "" };
  } catch {
    return null;
  }
}

type GhStatus = { readonly ok: boolean; readonly reason: "missing" | "unauthenticated" | null };

/** Verify the GitHub CLI is installed and authenticated. Never throws. */
function ghStatus(): GhStatus {
  const version = tryGh(["--version"], true);
  if (!version || version.exitCode !== 0) return { ok: false, reason: "missing" };
  const auth = tryGh(["auth", "status"], true);
  if (!auth || auth.exitCode !== 0) return { ok: false, reason: "unauthenticated" };
  return { ok: true, reason: null };
}

/**
 * Generate a SHA-256 manifest in an isolated temporary directory so publishing never
 * leaves an untracked SHA256SUMS.txt in the repository root.
 */
function generateChecksums(files: string[]): { readonly dir: string; readonly file: string } {
  const dir = mkdtempSync(join(tmpdir(), "afklivedesk-release-"));
  const checksumPath = join(dir, "SHA256SUMS.txt");
  const lines = files.map((file) => {
    const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
    // GitHub replaces spaces in asset names with dots.
    return `${hash}  ${basename(file).replace(/ /g, ".")}`;
  });
  writeFileSync(checksumPath, `${lines.join("\n")}\n`, "utf8");
  return { dir, file: checksumPath };
}

function warnNoGh(gh: GhStatus): void {
  console.warn("GitHub CLI no disponible: no se compilarán instaladores en local.");
  if (gh.reason === "missing") {
    console.warn(
      "  gh no está instalado. Descárgalo: https://cli.github.com/ (o `winget install GitHub.cli`)",
    );
  } else {
    console.warn("  gh no está autenticado. Ejecuta: gh auth login");
  }
  console.warn("  Se subirá la etiqueta y GitHub Actions compilará y publicará los instaladores.");
}

/**
 * Builds the sidecars + Windows installers, deletes the superseded ones and publishes the new pair
 * to GitHub Releases. Build failures throw because that is a genuine error in the explicit release path.
 */
async function buildAndPublish(opts: {
  readonly version: string;
  readonly prerelease: boolean;
  readonly tag: string;
  readonly target: string;
  readonly title: string;
  readonly notes: string;
}): Promise<void> {
  // A little slack for filesystems with coarse timestamps.
  const builtAt = Date.now() - 2000;
  console.log("Building Tauri sidecars (bun run tauri:sidecars)...");
  await runBunScript("tauri:sidecars");

  console.log("Building Windows installer (bun run tauri:build)...");
  await runBunScript("tauri:build");

  const installers = findInstallers(opts.version, builtAt, REPO_ROOT);
  if (installers.length !== 2) {
    throw new Error(
      `No se encontraron el .exe y el .msi de la versión ${opts.version} en target/release/bundle. ` +
        "Revisa la salida de 'bun run tauri:build'.",
    );
  }
  console.log("Cleaning superseded installers and build outputs...");
  const plan = planPrune(REPO_ROOT, { keep: installers, builtAt });
  describePrune(plan, REPO_ROOT);
  applyPrune(plan);
  console.log("Instaladores localizados:");
  for (const f of installers) console.log(`  ${f}`);

  const checksums = generateChecksums(installers);
  try {
    console.log(`gh release create ${opts.tag} (${opts.prerelease ? "prerelease" : "latest"})...`);
    console.log(`SHA256SUMS.txt generado: ${checksums.file}`);
    const args = [
      "release",
      "create",
      opts.tag,
      ...installers,
      checksums.file,
      "--repo",
      GITHUB_REPO,
      "--target",
      opts.target,
      "--title",
      opts.title,
      "--notes",
      opts.notes,
      opts.prerelease ? "--prerelease" : "--latest",
    ];
    const res = tryGh(args);
    if (!res || res.exitCode !== 0) {
      throw new Error(
        `gh release create falló${res ? ` (exit ${res.exitCode})` : ""}. ` +
          "Revisa 'gh auth status' y que el tag aún no exista en GitHub.",
      );
    }
    console.log(`Publicado en GitHub Releases: ${opts.tag}`);
  } finally {
    rmSync(checksums.dir, { recursive: true, force: true });
  }
}

async function syncCanary(release = false, slugOverride?: string, bump = "patch"): Promise<void> {
  console.log("sync:canary - Validating and pushing to canary branch");

  await runValidation();

  const current = await getCurrentBranch();
  if (current !== BRANCH_CANARY) {
    console.log(`Switching to ${BRANCH_CANARY}...`);
    await runGitVisible("checkout", BRANCH_CANARY);
  }

  let version: string | undefined;
  if (release) {
    const gh = ghStatus();
    version = await commitBump(bump);
    if (!gh.ok) {
      // The tag starts the CI release.
      warnNoGh(gh);
      const tag = contractTag("canary", await resolveUpdateSlug(slugOverride));
      await runGit("tag", "-a", tag, "-m", `Canary ${tag}`);
      await pushToRemotes(BRANCH_CANARY, tag);
      console.log(`sync:canary complete - GitHub Actions will publish ${tag}`);
      return;
    }
  }

  await pushToRemotes(BRANCH_CANARY);

  if (version !== undefined) {
    const slug = await resolveUpdateSlug(slugOverride);
    const tag = contractTag("canary", slug);
    // Embebe el tag del release + commit en el binario standalone del servidor
    // para que la app instalada reporte el mismo identificador que el release de
    // GitHub (<channel>-<YYYYMMDD>-<update-slug>-<HHMM>). Así el verificador no
    // dispara falsos positivos al comparar pkg.version vs el tag remoto.
    const commit = await runGit("rev-parse", "--short", "HEAD").catch(() => "unknown");
    await runBunFile("scripts/write-build-info.ts", tag, commit);
    await buildAndPublish({
      version,
      prerelease: true,
      tag,
      target: BRANCH_CANARY,
      title: `Canary ${tag}`,
      notes: `Canary pre-release ${tag} (build automático desde rama \`${BRANCH_CANARY}\`).`,
    });
  }

  console.log("sync:canary complete");
}

async function promoteStable(
  tag = false,
  message?: string,
  release = false,
  slugOverride?: string,
  bump = "patch",
): Promise<void> {
  console.log("promote:stable - Promoting canary to main (Stable)");

  // A GitHub release needs a tag, so --release implies --tag.
  if (release && !tag) {
    console.log("--release activa el tagging automático para el Release Estable.");
    tag = true;
  }

  // Verify canary is clean
  console.log("Verifying canary branch is clean...");
  const current = await getCurrentBranch();
  if (current !== BRANCH_CANARY) {
    console.log(`Switching to ${BRANCH_CANARY}...`);
    await runGitVisible("checkout", BRANCH_CANARY);
  }
  if (await hasUncommittedChanges()) {
    throw new Error("canary has uncommitted changes. Commit or stash them first.");
  }
  await assertMainUpToDate();

  await runValidation();

  if (release) {
    const gh = ghStatus();
    if (!gh.ok) {
      // The tag still starts the CI release, so the version is bumped anyway.
      warnNoGh(gh);
      release = false;
    }
  }
  // Committed on canary so the next canary release continues from this version.
  const version = tag ? await commitBump(bump) : undefined;
  if (version !== undefined) await pushToRemotes(BRANCH_CANARY);

  // Switch to main and merge
  console.log(`Switching to ${BRANCH_MAIN}...`);
  await runGitVisible("checkout", BRANCH_MAIN);

  console.log(`Merging ${BRANCH_CANARY} into ${BRANCH_MAIN} (--no-ff)...`);
  await runGitVisible(
    "merge",
    "--no-ff",
    BRANCH_CANARY,
    "-m",
    `chore(release): promote ${BRANCH_CANARY} to ${BRANCH_MAIN} (Stable)`,
  );

  // Create tag if requested, using the shared channel contract.
  const slug = await resolveUpdateSlug(slugOverride);
  const tagName = contractTag("stable", slug);
  if (tag) {
    const tagMsg = message ?? `Release ${tagName}`;
    console.log(`Creating tag ${tagName}...`);
    await runGit("tag", "-a", tagName, "-m", tagMsg);
    console.log(`Tag ${tagName} created`);
  }

  await pushToRemotes(BRANCH_MAIN, tag ? tagName : undefined);

  // Publish stable installers while still checked out on main.
  if (release && version !== undefined) {
    const commit = await runGit("rev-parse", "--short", "HEAD").catch(() => "unknown");
    await runBunFile("scripts/write-build-info.ts", tagName, commit);
    await buildAndPublish({
      version,
      prerelease: false,
      tag: tagName,
      target: BRANCH_MAIN,
      title: `Stable ${tagName}`,
      notes: message ?? `Release Estable ${tagName}`,
    });
  }

  // Return to canary
  console.log(`Returning to ${BRANCH_CANARY} for continued development...`);
  await runGitVisible("checkout", BRANCH_CANARY);

  console.log("promote:stable complete - main (Stable) updated, back on canary");
}

/** Prints what a run would do. Changes nothing. */
async function dryRun(
  command: string,
  opts: { tag: boolean; release: boolean; slug?: string; bump: string },
) {
  const stable = command === "promote:stable";
  const publishes = opts.release || (stable && opts.tag);
  console.log(`[dry run] ${command}: nothing will be changed, committed, pushed or published.`);
  console.log("  1. typecheck + test + test:node");
  if (!publishes) {
    console.log(
      `  2. push ${stable ? BRANCH_MAIN : BRANCH_CANARY}; version stays ${currentVersion(REPO_ROOT)}`,
    );
    return;
  }
  const { from, to } = await plannedBump(opts.bump);
  const commit = await runGit("rev-parse", "--short", "HEAD").catch(() => "unknown");
  const tag = contractTag(stable ? "stable" : "canary", updateSlug(to, commit, opts.slug));
  console.log(`  2. bump version ${from} -> ${to} and commit it on ${BRANCH_CANARY}`);
  for (const entry of readVersions(REPO_ROOT))
    console.log(`       ${entry.label}: ${entry.version} -> ${to}`);
  const dirty = await runGit("status", "--porcelain", ...(stable ? [] : ["--", ...VERSION_FILES]));
  if (dirty)
    console.log(`     ! the real run would stop: ${dirty.split(/\r?\n/).length} uncommitted change(s)`);
  const noGh = opts.release && !ghStatus().ok;
  if (noGh) console.log("     ! gh is not ready: the real run would skip the local build");
  console.log(
    `  3. push ${stable ? `${BRANCH_CANARY}, merge into ${BRANCH_MAIN}, tag and push` : BRANCH_CANARY}`,
  );
  console.log(`  4. release tag like ${tag} (the real one uses the new commit)`);
  if (!opts.release || noGh) {
    console.log("  5. GitHub Actions builds and publishes the installers for that tag");
    return;
  }
  console.log(`  5. build sidecars and installers for ${to}`);
  console.log(`  6. keep only the new ${to} .exe + .msi`);
  describePrune(planPrune(REPO_ROOT, { keep: [] }), REPO_ROOT, true);
  console.log(`  7. gh release create on ${GITHUB_REPO}`);
}

/** Accept both `sync:canary` and `sync-canary` spellings (and promote equivalents). */
function normalizeCommand(command: string): string {
  return command.replace(/^sync[-:]canary$/, "sync:canary").replace(/^promote[-:]stable$/, "promote:stable");
}

async function main() {
  const args = parseArgs({
    args: process.argv.slice(2),
    options: {
      tag: { type: "boolean", default: false },
      message: { type: "string" },
      release: { type: "boolean", default: false },
      slug: { type: "string" },
      bump: { type: "string", default: "patch" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: true,
  });

  const rawCommand = args.positionals[0];
  const command = rawCommand ? normalizeCommand(rawCommand) : undefined;

  if (args.values.slug !== undefined && !UPDATE_SLUG_RE.test(args.values.slug.toLowerCase())) {
    console.error(`Invalid --slug: ${args.values.slug}. Use lowercase letters, digits and single hyphens.`);
    process.exit(1);
  }

  if (args.values.help || !command) {
    console.log(`
Release Channel Manager

Usage:
  bun run sync:canary                              Validate and push to canary + local-audit
  bun run release:canary                           Validate + push canary, then publish NSIS/MSI pre-release
  bun run promote:stable                           Promote canary -> main (Stable)
  bun run promote:stable --tag                     Promote and create a stable tag
  bun run promote:stable --tag --message "notes"   Promote with custom tag message
  bun run release:stable                           Promote + tag, then publish official NSIS/MSI release

Options:
  --slug <slug>   Custom update slug, prefixed with the version (default: <version>-<short-commit>)
  --bump <bump>   patch (default), minor, major or an explicit x.y.z for runs that publish installers
  --dry-run       Show the plan without changing anything

Release tags use <channel>-<YYYYMMDD>-<update-slug>-<HHMM> in local time.
Commands:
  sync:canary      - typecheck + test + test:node; pushes canary (GitHub + local-audit).
                     With --release: also builds installers and publishes a GitHub Pre-release.
  promote:stable   - Verifies canary clean + green; merges --no-ff to main; tags if --tag; pushes main; returns to canary.
                     With --release: --tag is implied; builds installers and publishes an official GitHub Release (--latest).

--release and --tag bump the project version in every manifest and commit it on canary.
After a local build only the new .exe + .msi pair is kept.

Publishing a local build requires the GitHub CLI: install it and run 'gh auth login'.
Without gh, the tag is still pushed and GitHub Actions builds and publishes the installers.`);
    process.exit(0);
  }

  try {
    const bump = args.values.bump ?? "patch";
    if (args.values["dry-run"] && (command === "sync:canary" || command === "promote:stable")) {
      await dryRun(command, {
        tag: args.values.tag === true,
        release: args.values.release === true,
        ...(args.values.slug !== undefined ? { slug: args.values.slug } : {}),
        bump,
      });
      return;
    }
    switch (command) {
      case "sync:canary":
        await syncCanary(args.values.release, args.values.slug, bump);
        break;
      case "promote:stable":
        await promoteStable(
          args.values.tag,
          args.values.message,
          args.values.release,
          args.values.slug,
          bump,
        );
        break;
      default:
        console.error(`Unknown command: ${rawCommand}`);
        process.exit(1);
    }
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}

if (import.meta.main) {
  main();
}
