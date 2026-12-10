import type { DeckAccessRole, DeckManifest } from "../shared/schema.js";

/** Everyone but the admin gets the manifest without admin-only fields (share token, tags). */
export function manifestForRole<T extends DeckManifest | null | undefined>(
  manifest: T,
  role: DeckAccessRole | "none",
): T {
  if (!manifest || role === "admin") return manifest;
  return { ...manifest, shareToken: undefined, tags: [] };
}
