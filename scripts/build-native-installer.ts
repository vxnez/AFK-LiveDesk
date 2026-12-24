#!/usr/bin/env bun
/**
 * Construye el instalador de Windows (NSIS) para la shell nativa
 * `afklivedesk-native-desktop`.
 *
 * Produce `AFK-LiveDesk-Setup.exe` en la raiz del repositorio con:
 *  - shell nativa (egui/eframe)
 *  - servidor local `afklidedesk-server` como sidecar
 *  - `ffmpeg.exe` para reles RTMP y validacion PE/x64
 *  - accesos directos Inicio + Escritorio, desinstalador,
 *    metadatos de version y actualizacion in situ.
 *
 * No sube a GitHub Releases. Ese paso es exclusivo de
 * `bun run release:canary` / `bun run release:stable` y requiere
 * confirmacion expresa del usuario.
 *
 * Uso:
 *   bun scripts/build-native-installer.ts
 */

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, copyFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..");
const STAGE_DIR = join(REPO_ROOT, "target", "installer-stage");
const OUT_FILE = join(REPO_ROOT, "AFK-LiveDesk-Setup.exe");

const MAKENSIS_CANDIDATES = [
    join(process.env.LOCALAPPDATA ?? "", "tauri", "NSIS-3.13", "makensis.exe"),
    "C:\\Program Files (x86)\\NSIS\\makensis.exe",
    "C:\\Program Files\\NSIS\\makensis.exe",
    "makensis.exe",
];

function sh(command: string): void {
    execSync(command, { stdio: "inherit", cwd: REPO_ROOT, shell: true });
}

function findMakensis(): string {
    for (const candidate of MAKENSIS_CANDIDATES) {
        if (existsSync(candidate)) return candidate;
    }
    throw new Error(
        "No se encontro makensis. Instale NSIS o asegure que la cache de Tauri " +
            "contiene NSIS-3.13 en %LOCALAPPDATA%\\tauri\\NSIS-3.13\\makensis.exe",
    );
}

function main(): void {
    const makensis = findMakensis();

    console.log("[1/4] Limpiando area de staged...");
    rmSync(STAGE_DIR, { recursive: true, force: true });
    mkdirSync(STAGE_DIR, { recursive: true });

    console.log("[2/4] Construyendo shell nativa en modo release...");
    sh("cargo build --release -p afklivedesk-native-desktop");

    const nativeExe = join(
        REPO_ROOT,
        "target",
        "release",
        "afklivedesk-native-desktop.exe",
    );
    if (!existsSync(nativeExe)) {
        throw new Error(
            `No se encontro el binario liberado: ${nativeExe}`,
        );
    }

    console.log("[3/4] Estagiando archivos del instalador...");
    copyFileSync(nativeExe, join(STAGE_DIR, "afklivedesk-native-desktop.exe"));

    const serverCandidates = [
        join(
            REPO_ROOT,
            "apps",
            "tauri-desktop",
            "src-tauri",
            "binaries",
            "afklivedesk-server-x86_64-pc-windows-msvc.exe",
        ),
        join(
            REPO_ROOT,
            "target",
            "release",
            "afklivedesk-server.exe",
        ),
    ];
    let serverExe = "";
    for (const candidate of serverCandidates) {
        if (existsSync(candidate)) {
            serverExe = candidate;
            break;
        }
    }
    if (!serverExe) {
        throw new Error(
            "No se encontro el servidor lateral afklivedesk-server. Ejecute " +
                "'bun run tauri:sidecars' primero o provea el binario.",
        );
    }
    copyFileSync(
        serverExe,
        join(STAGE_DIR, "afklivedesk-server-x86_64-pc-windows-msvc.exe"),
    );

    const ffmpegCandidates = [
        join(
            REPO_ROOT,
            "apps",
            "tauri-desktop",
            "src-tauri",
            "resources",
            "ffmpeg.exe",
        ),
        join(REPO_ROOT, "packages", "server", "vendor", "ffmpeg.exe"),
    ];
    let ffmpegExe = "";
    for (const candidate of ffmpegCandidates) {
        if (existsSync(candidate)) {
            ffmpegExe = candidate;
            break;
        }
    }
    if (!ffmpegExe) {
        throw new Error(
            "No se encontro ffmpeg.exe. Provee resources/ffmpeg.exe o packages/server/vendor/ffmpeg.exe.",
        );
    }
    copyFileSync(ffmpegExe, join(STAGE_DIR, "ffmpeg.exe"));

    const staged = readdirSync(STAGE_DIR);
    console.log("   Archivos estagiados:", staged.join(", "));

    console.log("[4/4] Ejecutando makensis...");
    sh(
        `"${makensis}" /V4 /DSTAGING_DIR="${STAGE_DIR}" /DOUT_FILE="${OUT_FILE}" "${join(
            REPO_ROOT,
            "apps",
            "native-desktop",
            "installer",
            "afklivedesk-installer.nsi",
        )}"`,
    );

    if (!existsSync(OUT_FILE)) {
        throw new Error(`No se genero el instalador: ${OUT_FILE}`);
    }

    console.log(`Instalador generado: ${OUT_FILE}`);
    console.log(
        "NOTA: No commitear .exe, instaladores, target/ ni SHA256SUMS.txt. " +
            "Este script solo construye localmente; no publica en GitHub Releases.",
    );
}

main();
