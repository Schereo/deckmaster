import fs from "node:fs";
import path from "node:path";
import { type CodexRunner, type CodexStatus, CodexError, threadIdFrom } from "./codex.js";

/**
 * Image generation over a ChatGPT subscription: Codex (`codex exec` with the
 * built-in `$imagegen` skill, gpt-image) draws the picture through the shared,
 * locked-down runner in codex.ts. Images count against the account's Codex
 * usage, not an API key.
 */

export const IMAGE_GEN_LIMITS = Object.freeze({
  promptMax: 4000,
  /** gpt-image returns ~3 MB PNGs. */
  imageMaxBytes: 20_000_000,
  maxReferences: 4,
});

export const ASPECT_RATIOS = ["16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export type ImageFormat = "png" | "jpg" | "webp";

function orientation(aspect: AspectRatio): string {
  const [w, h] = aspect.split(":").map(Number);
  if (w === h) return "square";
  return w > h ? "landscape" : "portrait";
}

/** The instruction Codex gets in front of the caller's prompt. */
export function codexInstruction(prompt: string, aspect: AspectRatio, referenceCount: number): string {
  const refs =
    referenceCount === 0
      ? ""
      : referenceCount === 1
        ? " Use the attached image as visual reference."
        : ` Use the ${referenceCount} attached images as visual references.`;
  return (
    `$imagegen Generate exactly one image in ${orientation(aspect)} format ${aspect}.${refs} ` +
    "Do not run commands, do not read or write files.\n\n" +
    prompt
  );
}

/** Job arguments after the shared base flags (pure, for tests). */
export function imageArgs(workDir: string, prompt: string, aspect: AspectRatio, referencePaths: string[] = []): string[] {
  return [
    ...referencePaths.flatMap((p) => ["--image", p]),
    "--cd",
    workDir,
    codexInstruction(prompt, aspect, referencePaths.length),
  ];
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

/** Image format from the leading bytes, or null for anything else. */
export function sniffImageFormat(b: Uint8Array): ImageFormat | null {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.length > 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) return "png";
  if (buf.length > 3 && buf.subarray(0, 3).equals(JPEG_MAGIC)) return "jpg";
  if (
    buf.length > 12 &&
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** The run's image: generated_images/<thread>/…, else the newest image anywhere below generated_images. */
export function findGeneratedImage(codexHome: string, threadId: string | null): string | null {
  const root = path.join(codexHome, "generated_images");
  if (!fs.existsSync(root)) return null;
  const found: string[] = [];
  const collect = (dir: string, depth: number) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) collect(p, depth + 1);
      else if (e.isFile() && /\.(png|jpe?g|webp)$/i.test(e.name)) found.push(p);
    }
  };
  const own = threadId ? path.join(root, threadId) : null;
  if (own && fs.existsSync(own)) collect(own, 2);
  if (!found.length) collect(root, 0);
  if (!found.length) return null;
  return found
    .map((p) => ({ p, t: fs.statSync(p).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0].p;
}

export interface ReferenceImage {
  bytes: Uint8Array;
}

export interface GenerateImageRequest {
  prompt: string;
  aspect?: AspectRatio;
  references?: ReferenceImage[];
  signal?: AbortSignal;
}

export interface GeneratedImage {
  bytes: Buffer;
  format: ImageFormat;
  durationMs: number;
}

export interface ImageGenerator {
  status(): CodexStatus;
  generate(req: GenerateImageRequest): Promise<GeneratedImage>;
}

export function createImageGenerator(runner: CodexRunner): ImageGenerator {
  return {
    status: () => runner.status(),

    async generate(req) {
      const prompt = typeof req.prompt === "string" ? req.prompt.trim() : "";
      const aspect = req.aspect ?? "16:9";
      const references = req.references ?? [];
      if (
        !prompt ||
        prompt.length > IMAGE_GEN_LIMITS.promptMax ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(prompt) ||
        !ASPECT_RATIOS.includes(aspect) ||
        references.length > IMAGE_GEN_LIMITS.maxReferences ||
        references.some((r) => !sniffImageFormat(r.bytes) || r.bytes.byteLength > IMAGE_GEN_LIMITS.imageMaxBytes)
      ) {
        throw new CodexError("invalid_input", "Invalid image generation request.");
      }
      const started = Date.now();
      const image = await runner.run<{ bytes: Buffer; format: ImageFormat }>({
        kind: "image",
        signal: req.signal,
        emptyMessage: "Codex finished without an image. Rephrase the prompt (it may have been refused) and try again.",
        args: ({ work }) => {
          const refPaths = references.map((ref, i) => {
            const p = path.join(work, `reference-${i + 1}.${sniffImageFormat(ref.bytes)}`);
            fs.writeFileSync(p, ref.bytes, { mode: 0o600 });
            return p;
          });
          return imageArgs(work, prompt, aspect, refPaths);
        },
        result: ({ home, stdout }) => {
          const file = findGeneratedImage(home, threadIdFrom(stdout));
          if (!file) return null;
          const bytes = fs.readFileSync(file);
          const format = sniffImageFormat(bytes);
          if (!format || bytes.length > IMAGE_GEN_LIMITS.imageMaxBytes) return null;
          return { bytes, format };
        },
        describe: (img) => `${Math.round(img.bytes.length / 1000)} kB`,
      });
      return { ...image, durationMs: Date.now() - started };
    },
  };
}
