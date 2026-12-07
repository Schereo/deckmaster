import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Image generation over a ChatGPT subscription: the server runs the Codex CLI
 * (`codex exec` with the built-in `$imagegen` skill, gpt-image) and hands back
 * the picture. Images count against the account's Codex usage, not an API key.
 *
 * Codex is an agent, so it runs locked down: no shell, browser, apps or
 * plugins, a read-only sandbox, `--ephemeral`, no user config or rules, and a
 * minimal environment (no DeckMaster secrets). Every run gets a fresh
 * CODEX_HOME in a temp directory holding a copy of auth.json; Codex writes its
 * databases, logs and the image there, and the directory is deleted afterwards.
 * Only a renewed auth.json goes back to the persistent login directory.
 *
 * One run at a time (a token refresh during a run must not race a second run
 * using the old token), with at most `maxQueued` requests waiting behind it.
 * Logs carry only size, duration and fixed error codes, never the prompt or
 * Codex output.
 */

/** Path of the Codex binary (Docker image: /opt/codex/codex). */
export const CODEX_BIN_ENV = "DECKMASTER_CODEX_BIN";
/** Persistent directory holding the Codex login (auth.json), e.g. a Docker volume. */
export const CODEX_HOME_ENV = "DECKMASTER_CODEX_HOME";
/** Where per-run temp directories go (defaults to the OS temp dir). */
export const CODEX_RUN_DIR_ENV = "DECKMASTER_CODEX_RUN_DIR";

export const IMAGE_GEN_LIMITS = Object.freeze({
  promptMax: 4000,
  /** Measured 30–60 s per image. */
  timeoutMs: 300_000,
  /** gpt-image returns ~3 MB PNGs. */
  imageMaxBytes: 20_000_000,
  maxQueued: 4,
  maxReferences: 4,
  /** Codex output kept only to classify failures, never logged. */
  outputMax: 2_000_000,
});

export const ASPECT_RATIOS = ["16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export type ImageFormat = "png" | "jpg" | "webp";

export const IMAGE_GEN_ERROR_CODES = [
  "not_installed",
  "not_logged_in",
  "invalid_input",
  "busy",
  "quota",
  "timeout",
  "aborted",
  "no_image",
  "codex",
] as const;
export type ImageGenErrorCode = (typeof IMAGE_GEN_ERROR_CODES)[number];

const ERROR_INFO: Record<ImageGenErrorCode, { status: 400 | 429 | 499 | 502 | 503 | 504; message: string }> = {
  not_installed: {
    status: 503,
    message: "Image generation is not set up on this server (Codex CLI not configured).",
  },
  not_logged_in: {
    status: 503,
    message:
      "Codex is not logged in on this server. An admin has to run `codex login --device-auth` in the DeckMaster container (see DEPLOYMENT.md).",
  },
  invalid_input: { status: 400, message: "Invalid image generation request." },
  busy: { status: 429, message: "Too many image requests are queued. Try again in a few minutes." },
  quota: { status: 429, message: "The ChatGPT/Codex usage limit is reached. Try again later." },
  timeout: { status: 504, message: "Image generation timed out." },
  aborted: { status: 499, message: "Image generation was cancelled." },
  no_image: {
    status: 502,
    message: "Codex finished without an image. Rephrase the prompt (it may have been refused) and try again.",
  },
  codex: { status: 502, message: "Codex failed to generate the image." },
};

export class ImageGenError extends Error {
  readonly code: ImageGenErrorCode;
  readonly status: number;

  constructor(code: ImageGenErrorCode, message?: string) {
    super(message ?? ERROR_INFO[code].message);
    this.name = "ImageGenError";
    this.code = code;
    this.status = ERROR_INFO[code].status;
  }
}

/**
 * Features Codex 0.172.0 must not use. An unknown name makes `codex exec`
 * fail, so re-check this list against `codex features list` after an update.
 */
export const DISABLED_FEATURES = Object.freeze([
  "shell_tool",
  "unified_exec",
  "apps",
  "plugins",
  "browser_use",
  "browser_use_external",
  "in_app_browser",
  "view_image",
  "skill_search",
]);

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

/** Arguments for `codex exec` (pure, for tests). */
export function codexArgs(
  workDir: string,
  prompt: string,
  aspect: AspectRatio,
  referencePaths: string[] = [],
): string[] {
  return [
    "exec",
    "--skip-git-repo-check",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox",
    "read-only",
    "--json",
    "--color",
    "never",
    ...DISABLED_FEATURES.flatMap((f) => ["--disable", f]),
    ...referencePaths.flatMap((p) => ["--image", p]),
    "--cd",
    workDir,
    codexInstruction(prompt, aspect, referencePaths.length),
  ];
}

/** Environment for Codex: only these values, nothing from the DeckMaster process. */
export function codexEnv(home: string, codexHome: string): Record<string, string> {
  return {
    HOME: home,
    CODEX_HOME: codexHome,
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    NO_COLOR: "1",
  };
}

/** Classifies a failure from Codex output. The text never leaves this function. */
export function classifyFailure(output: string): ImageGenErrorCode {
  const t = output.toLowerCase();
  if (/usage limit|rate limit|too many requests|\b429\b|quota|purchase more credits/.test(t)) return "quota";
  if (
    /\b401\b|unauthori[sz]ed|not logged in|please log ?in|login again|sign in again|refresh token|token (is )?expired|codex login/.test(
      t,
    )
  ) {
    return "not_logged_in";
  }
  return "codex";
}

function jsonLines(stdout: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const j = JSON.parse(line);
      if (j && typeof j === "object") out.push(j);
    } catch {
      /* not a JSON line */
    }
  }
  return out;
}

/** Thread id of the run, from the `thread.started` event. */
export function threadIdFrom(stdout: string): string | null {
  for (const j of jsonLines(stdout)) {
    if (j.type === "thread.started" && typeof j.thread_id === "string" && /^[A-Za-z0-9-]{8,80}$/.test(j.thread_id)) {
      return j.thread_id;
    }
  }
  return null;
}

/** Did Codex report an `error` or `turn.failed` event? */
export function hasErrorEvent(stdout: string): boolean {
  return jsonLines(stdout).some((j) => j.type === "error" || j.type === "turn.failed");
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

/**
 * If Codex renewed the login, copy the new auth.json back to the persistent
 * directory (otherwise the next run would use a spent refresh token). Only a
 * JSON object, atomically, mode 0600. Returns whether it wrote.
 */
export function persistRenewedAuth(tmpAuth: string, persistentAuth: string): boolean {
  if (!fs.existsSync(tmpAuth)) return false;
  const next = fs.readFileSync(tmpAuth);
  if (fs.existsSync(persistentAuth) && fs.readFileSync(persistentAuth).equals(next)) return false;
  try {
    const j = JSON.parse(next.toString("utf8"));
    if (!j || typeof j !== "object" || Array.isArray(j)) return false;
  } catch {
    return false;
  }
  const staging = `${persistentAuth}.new`;
  fs.writeFileSync(staging, next, { mode: 0o600 });
  fs.renameSync(staging, persistentAuth);
  return true;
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

export interface ImageGenStatus {
  /** Codex binary and login directory are configured and the binary exists. */
  installed: boolean;
  /** A login (auth.json) is present. */
  loggedIn: boolean;
}

export interface ImageGenerator {
  status(): ImageGenStatus;
  generate(req: GenerateImageRequest): Promise<GeneratedImage>;
}

export interface CodexImageGeneratorOptions {
  codexBin?: string | null;
  codexHome?: string | null;
  runDir?: string;
  timeoutMs?: number;
  log?: (line: string) => void;
  spawn?: typeof nodeSpawn;
}

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Image generator that runs the Codex CLI (see the module comment). */
export function createCodexImageGenerator(o: CodexImageGeneratorOptions = {}): ImageGenerator {
  const log = o.log ?? ((line: string) => console.log(line));
  const spawn = o.spawn ?? nodeSpawn;
  const codexBin = o.codexBin || null;
  const codexHome = o.codexHome || null;
  const runDir = o.runDir || os.tmpdir();
  const timeoutMs = o.timeoutMs ?? IMAGE_GEN_LIMITS.timeoutMs;
  const persistentAuth = codexHome ? path.join(codexHome, "auth.json") : null;
  let chain: Promise<void> = Promise.resolve();
  let waiting = 0;

  const installed = () => !!codexBin && !!codexHome && fs.existsSync(codexBin);
  const loggedIn = () => installed() && !!persistentAuth && fs.existsSync(persistentAuth);

  const fail = (code: ImageGenErrorCode): never => {
    log(`[image-gen] failed: ${code}`);
    throw new ImageGenError(code);
  };

  function execCodex(args: string[], cwd: string, env: Record<string, string>, signal?: AbortSignal): Promise<RunResult> {
    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const child = spawn(codexBin as string, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      const stop = () => {
        child.kill("SIGTERM");
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        }, 5_000).unref();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);
      signal?.addEventListener("abort", stop, { once: true });
      const done = (code: number | null) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        resolve({ code, stdout, stderr, timedOut });
      };
      child.stdout?.on("data", (d: Buffer) => {
        if (stdout.length < IMAGE_GEN_LIMITS.outputMax) stdout += d.toString("utf8");
      });
      child.stderr?.on("data", (d: Buffer) => {
        if (stderr.length < IMAGE_GEN_LIMITS.outputMax) stderr += d.toString("utf8");
      });
      child.on("error", () => done(-1));
      child.on("close", (code) => done(code));
    });
  }

  async function run(req: Required<Pick<GenerateImageRequest, "prompt" | "aspect">> & GenerateImageRequest) {
    const started = Date.now();
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    const tmp = fs.mkdtempSync(path.join(runDir, "deckmaster-imagegen-"));
    const home = path.join(tmp, "codex");
    const work = path.join(tmp, "work");
    try {
      fs.mkdirSync(home, { mode: 0o700 });
      fs.mkdirSync(work, { mode: 0o700 });
      fs.copyFileSync(persistentAuth as string, path.join(home, "auth.json"));
      const refPaths = (req.references ?? []).map((ref, i) => {
        const p = path.join(work, `reference-${i + 1}.${sniffImageFormat(ref.bytes)}`);
        fs.writeFileSync(p, ref.bytes, { mode: 0o600 });
        return p;
      });

      const r = await execCodex(codexArgs(work, req.prompt, req.aspect, refPaths), work, codexEnv(tmp, home), req.signal);

      // Keep a renewed login even if the run failed.
      try {
        persistRenewedAuth(path.join(home, "auth.json"), persistentAuth as string);
      } catch {
        log("[image-gen] could not write back the renewed Codex login");
      }
      if (req.signal?.aborted) fail("aborted");
      if (r.timedOut) fail("timeout");
      const file = findGeneratedImage(home, threadIdFrom(r.stdout));
      if (!file) {
        fail(r.code === 0 && !hasErrorEvent(r.stdout) ? "no_image" : classifyFailure(`${r.stdout}\n${r.stderr}`));
      }
      const bytes = fs.readFileSync(file as string);
      const format = sniffImageFormat(bytes);
      if (!format || bytes.length > IMAGE_GEN_LIMITS.imageMaxBytes) fail("no_image");
      const durationMs = Date.now() - started;
      log(`[image-gen] done (${Math.round(bytes.length / 1000)} kB, ${Math.round(durationMs / 1000)} s)`);
      return { bytes, format: format as ImageFormat, durationMs };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  return {
    status: () => ({ installed: installed(), loggedIn: loggedIn() }),

    async generate(req) {
      const prompt = typeof req.prompt === "string" ? req.prompt.trim() : "";
      if (
        !prompt ||
        prompt.length > IMAGE_GEN_LIMITS.promptMax ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(prompt)
      ) {
        fail("invalid_input");
      }
      const aspect = req.aspect ?? "16:9";
      if (!ASPECT_RATIOS.includes(aspect)) fail("invalid_input");
      const references = req.references ?? [];
      if (
        references.length > IMAGE_GEN_LIMITS.maxReferences ||
        references.some((r) => !sniffImageFormat(r.bytes) || r.bytes.byteLength > IMAGE_GEN_LIMITS.imageMaxBytes)
      ) {
        fail("invalid_input");
      }
      if (!installed()) fail("not_installed");
      if (!loggedIn()) fail("not_logged_in");
      if (req.signal?.aborted) fail("aborted");
      if (waiting > IMAGE_GEN_LIMITS.maxQueued) fail("busy");

      waiting++;
      const previous = chain;
      let release!: () => void;
      chain = new Promise((ok) => (release = ok));
      try {
        await previous;
        if (req.signal?.aborted) fail("aborted");
        return await run({ ...req, prompt, aspect, references });
      } catch (err) {
        if (err instanceof ImageGenError) throw err;
        log("[image-gen] failed: codex");
        throw new ImageGenError("codex");
      } finally {
        waiting--;
        release();
      }
    },
  };
}

/** Reads DECKMASTER_CODEX_BIN / DECKMASTER_CODEX_HOME / DECKMASTER_CODEX_RUN_DIR. */
export function createImageGeneratorFromEnv(env: NodeJS.ProcessEnv = process.env): ImageGenerator {
  return createCodexImageGenerator({
    codexBin: env[CODEX_BIN_ENV]?.trim() || null,
    codexHome: env[CODEX_HOME_ENV]?.trim() || null,
    runDir: env[CODEX_RUN_DIR_ENV]?.trim() || undefined,
  });
}
