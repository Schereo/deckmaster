import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readDecktronEnv } from "./env.js";

/**
 * Shared runner for the Codex CLI on a ChatGPT subscription. Image generation
 * (image-gen.ts) and wording (wording.ts) both run `codex exec` through it, so
 * they share one queue and one login.
 *
 * Codex is an agent, so it runs locked down: no shell, browser, apps or
 * plugins, a read-only sandbox, `--ephemeral`, no user config or rules, and a
 * minimal environment (no Decktron secrets). Every run gets a fresh
 * CODEX_HOME in a temp directory holding a copy of auth.json; Codex writes its
 * databases, logs and outputs there, and the directory is deleted afterwards.
 * Only a renewed auth.json goes back to the persistent login directory.
 *
 * One run at a time (a token refresh during a run must not race a second run
 * using the old token), with at most `maxQueued` requests waiting behind it.
 * Logs carry only the job kind, size, duration and fixed error codes, never
 * prompts or Codex output.
 */

/** Path of the Codex binary (Docker image: /opt/codex/codex). */
export const CODEX_BIN_ENV = "DECKTRON_CODEX_BIN";
/** Persistent directory holding the Codex login (auth.json), e.g. a Docker volume. */
export const CODEX_HOME_ENV = "DECKTRON_CODEX_HOME";
/** Where per-run temp directories go (defaults to the OS temp dir). */
export const CODEX_RUN_DIR_ENV = "DECKTRON_CODEX_RUN_DIR";

export const CODEX_LIMITS = Object.freeze({
  /** Measured 30–60 s per image; text runs are faster. */
  timeoutMs: 300_000,
  maxQueued: 4,
  /** Codex output kept only to classify failures, never logged. */
  outputMax: 2_000_000,
});

export const CODEX_ERROR_CODES = [
  "not_installed",
  "not_logged_in",
  "invalid_input",
  "busy",
  "quota",
  "timeout",
  "aborted",
  "no_result",
  "codex",
] as const;
export type CodexErrorCode = (typeof CODEX_ERROR_CODES)[number];

const ERROR_INFO: Record<CodexErrorCode, { status: 400 | 429 | 499 | 502 | 503 | 504; message: string }> = {
  not_installed: {
    status: 503,
    message: "Codex is not set up on this server (DECKTRON_CODEX_BIN / DECKTRON_CODEX_HOME).",
  },
  not_logged_in: {
    status: 503,
    message:
      "Codex is not logged in on this server. An admin has to run `codex login --device-auth` in the Decktron container (see DEPLOYMENT.md).",
  },
  invalid_input: { status: 400, message: "Invalid Codex request." },
  busy: { status: 429, message: "Too many Codex requests are queued. Try again in a few minutes." },
  quota: { status: 429, message: "The ChatGPT/Codex usage limit is reached. Try again later." },
  timeout: { status: 504, message: "Codex timed out." },
  aborted: { status: 499, message: "The Codex request was cancelled." },
  no_result: { status: 502, message: "Codex finished without a result. Rephrase the request and try again." },
  codex: { status: 502, message: "Codex failed." },
};

export class CodexError extends Error {
  readonly code: CodexErrorCode;
  readonly status: number;

  constructor(code: CodexErrorCode, message?: string) {
    super(message ?? ERROR_INFO[code].message);
    this.name = "CodexError";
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

/** `codex exec` flags every job starts with (pure, for tests). */
export function baseExecArgs(): string[] {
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
  ];
}

/** Environment for Codex: only these values, nothing from the Decktron process. */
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
export function classifyFailure(output: string): CodexErrorCode {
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

export interface CodexStatus {
  /** Codex binary and login directory are configured and the binary exists. */
  installed: boolean;
  /** A login (auth.json) is present. */
  loggedIn: boolean;
}

export interface CodexRunDirs {
  /** Throwaway CODEX_HOME of this run. */
  home: string;
  /** Empty working directory (`--cd`); jobs may place input files here. */
  work: string;
}

export interface CodexRunOutput extends CodexRunDirs {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface CodexJob<T> {
  /** Short name for logs, e.g. "image" or "wording". */
  kind: string;
  /** Arguments after `baseExecArgs()`, ending with `--cd <work>` and the prompt. May write input files first. */
  args(dirs: CodexRunDirs): string[];
  /** Reads the result after Codex exited; null means "no result". Runs before the temp dir is deleted. */
  result(run: CodexRunOutput): T | null;
  /** Log line suffix for a successful result, e.g. its size. */
  describe?(result: T): string;
  /** Message for a run that ended cleanly without a result. */
  emptyMessage?: string;
  signal?: AbortSignal;
}

export interface CodexRunner {
  status(): CodexStatus;
  run<T>(job: CodexJob<T>): Promise<T>;
}

export interface CodexRunnerOptions {
  codexBin?: string | null;
  codexHome?: string | null;
  runDir?: string;
  timeoutMs?: number;
  log?: (line: string) => void;
  spawn?: typeof nodeSpawn;
}

interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export function createCodexRunner(o: CodexRunnerOptions = {}): CodexRunner {
  const log = o.log ?? ((line: string) => console.log(line));
  const spawn = o.spawn ?? nodeSpawn;
  const codexBin = o.codexBin || null;
  const codexHome = o.codexHome || null;
  const runDir = o.runDir || os.tmpdir();
  const timeoutMs = o.timeoutMs ?? CODEX_LIMITS.timeoutMs;
  const persistentAuth = codexHome ? path.join(codexHome, "auth.json") : null;
  let chain: Promise<void> = Promise.resolve();
  let waiting = 0;

  const installed = () => !!codexBin && !!codexHome && fs.existsSync(codexBin);
  const loggedIn = () => installed() && !!persistentAuth && fs.existsSync(persistentAuth);

  const fail = (kind: string, code: CodexErrorCode, message?: string): never => {
    log(`[codex] ${kind} failed: ${code}`);
    throw new CodexError(code, message);
  };

  function execCodex(args: string[], cwd: string, env: Record<string, string>, signal?: AbortSignal): Promise<ExecResult> {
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
        if (stdout.length < CODEX_LIMITS.outputMax) stdout += d.toString("utf8");
      });
      child.stderr?.on("data", (d: Buffer) => {
        if (stderr.length < CODEX_LIMITS.outputMax) stderr += d.toString("utf8");
      });
      child.on("error", () => done(-1));
      child.on("close", (code) => done(code));
    });
  }

  async function runOnce<T>(job: CodexJob<T>): Promise<T> {
    const started = Date.now();
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    const tmp = fs.mkdtempSync(path.join(runDir, `decktron-codex-${job.kind}-`));
    const dirs: CodexRunDirs = { home: path.join(tmp, "codex"), work: path.join(tmp, "work") };
    try {
      fs.mkdirSync(dirs.home, { mode: 0o700 });
      fs.mkdirSync(dirs.work, { mode: 0o700 });
      fs.copyFileSync(persistentAuth as string, path.join(dirs.home, "auth.json"));

      const r = await execCodex([...baseExecArgs(), ...job.args(dirs)], dirs.work, codexEnv(tmp, dirs.home), job.signal);

      // Keep a renewed login even if the run failed.
      try {
        persistRenewedAuth(path.join(dirs.home, "auth.json"), persistentAuth as string);
      } catch {
        log("[codex] could not write back the renewed login");
      }
      if (job.signal?.aborted) fail(job.kind, "aborted");
      if (r.timedOut) fail(job.kind, "timeout");
      const out = job.result({ ...dirs, code: r.code, stdout: r.stdout, stderr: r.stderr });
      if (out === null) {
        if (r.code === 0 && !hasErrorEvent(r.stdout)) fail(job.kind, "no_result", job.emptyMessage);
        fail(job.kind, classifyFailure(`${r.stdout}\n${r.stderr}`));
      }
      const detail = job.describe ? `${job.describe(out as T)}, ` : "";
      log(`[codex] ${job.kind} done (${detail}${Math.round((Date.now() - started) / 1000)} s)`);
      return out as T;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  return {
    status: () => ({ installed: installed(), loggedIn: loggedIn() }),

    async run(job) {
      if (!installed()) fail(job.kind, "not_installed");
      if (!loggedIn()) fail(job.kind, "not_logged_in");
      if (job.signal?.aborted) fail(job.kind, "aborted");
      if (waiting > CODEX_LIMITS.maxQueued) fail(job.kind, "busy");

      waiting++;
      const previous = chain;
      let release!: () => void;
      chain = new Promise((ok) => (release = ok));
      try {
        await previous;
        if (job.signal?.aborted) fail(job.kind, "aborted");
        return await runOnce(job);
      } catch (err) {
        if (err instanceof CodexError) throw err;
        log(`[codex] ${job.kind} failed: codex`);
        throw new CodexError("codex");
      } finally {
        waiting--;
        release();
      }
    },
  };
}

/** Reads DECKTRON_CODEX_BIN / DECKTRON_CODEX_HOME / DECKTRON_CODEX_RUN_DIR (with legacy DECKMASTER_* fallback). */
export function createCodexRunnerFromEnv(env: NodeJS.ProcessEnv = process.env): CodexRunner {
  return createCodexRunner({
    codexBin: readDecktronEnv("CODEX_BIN", env)?.trim() || null,
    codexHome: readDecktronEnv("CODEX_HOME", env)?.trim() || null,
    runDir: readDecktronEnv("CODEX_RUN_DIR", env)?.trim() || undefined,
  });
}
