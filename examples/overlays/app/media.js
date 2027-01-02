/**
 * afklivedesk media helpers: the pure parts of the Media Library view (Multichat "media"). Plain ES module, no
 * imports and no DOM, so it can be tested under any runtime. Network calls live in library.js.
 */

export const MEDIA_TYPES = Object.freeze({
  "image/png": "image",
  "image/jpeg": "image",
  "image/gif": "image",
  "image/webp": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "audio/mpeg": "audio",
  "audio/wav": "audio",
  "audio/ogg": "audio",
  "audio/mp4": "audio",
});

export const ACCEPT = Object.keys(MEDIA_TYPES).join(",");

export const FILTERS = Object.freeze({
  all: null,
  sounds: "audio",
  images: "image",
  videos: "video",
});

const MAX_NAME = 100;

export function cleanName(input) {
  return String(input ?? "")
    .trim()
    .slice(0, MAX_NAME);
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function usageByUrl(rules) {
  const counts = new Map();
  for (const rule of rules ?? []) {
    const urls = new Set();
    for (const step of [rule.introSound, ...(rule.steps ?? [])]) {
      if (step?.kind === "sound" && typeof step.url === "string") urls.add(step.url);
    }
    for (const url of urls) counts.set(url, (counts.get(url) ?? 0) + 1);
  }
  return counts;
}

export function filterItems(items, { filter = "all", query = "" } = {}) {
  const kind = FILTERS[filter] ?? null;
  const needle = String(query).trim().toLowerCase();
  return items.filter(
    (item) =>
      (kind === null || item.kind === kind) && (needle === "" || item.name.toLowerCase().includes(needle)),
  );
}
