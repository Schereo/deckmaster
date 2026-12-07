import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DISABLED_FEATURES,
  ImageGenError,
  classifyFailure,
  codexArgs,
  codexEnv,
  createCodexImageGenerator,
  findGeneratedImage,
  persistRenewedAuth,
  sniffImageFormat,
  threadIdFrom,
} from "../src/server/image-gen.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const THREAD = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

interface FakeRun {
  args: string[];
  env: Record<string, string>;
  cwd: string;
}

type Outcome = { code?: number; stdout?: string; stderr?: string; hang?: boolean };
type Behavior = (run: FakeRun) => Outcome | Promise<Outcome>;

/** spawn() stand-in: runs `behavior` against the env Codex would get, then closes. */
function fakeSpawn(behavior: Behavior, runs: FakeRun[]) {
  return ((_cmd: string, args: string[], opts: { env: Record<string, string>; cwd: string }) => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
      exitCode: number | null;
      signalCode: string | null;
      kill: (sig?: string) => boolean;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.signalCode = null;
    const run = { args, env: opts.env, cwd: opts.cwd };
    runs.push(run);
    const finish = (code: number | null, signal: string | null) => {
      child.exitCode = code;
      child.signalCode = signal;
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => child.emit("close", code, signal));
    };
    child.kill = (sig = "SIGTERM") => {
      if (child.exitCode === null && child.signalCode === null) finish(null, sig);
      return true;
    };
    setImmediate(async () => {
      const r = await behavior(run);
      if (r.hang || child.signalCode) return;
      if (r.stdout) child.stdout.write(r.stdout);
      if (r.stderr) child.stderr.write(r.stderr);
      finish(r.code ?? 0, null);
    });
    return child;
  }) as unknown as typeof import("node:child_process").spawn;
}

const paints: Behavior = ({ env }) => {
  const dir = path.join(env.CODEX_HOME, "generated_images", THREAD);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ig_1.png"), PNG);
  return { stdout: `{"type":"thread.started","thread_id":"${THREAD}"}\n{"type":"turn.completed"}\n` };
};

describe("Codex image generator", () => {
  let root: string;
  let codexBin: string;
  let codexHome: string;
  let runDir: string;
  let logs: string[];

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "deckmaster-imagegen-test-"));
    codexBin = path.join(root, "codex");
    fs.writeFileSync(codexBin, "");
    codexHome = path.join(root, "login");
    fs.mkdirSync(codexHome);
    fs.writeFileSync(path.join(codexHome, "auth.json"), '{"tokens":{"refresh_token":"old"}}');
    runDir = path.join(root, "runs");
    logs = [];
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function generator(behavior: Behavior, runs: FakeRun[] = [], extra: { timeoutMs?: number } = {}) {
    return createCodexImageGenerator({
      codexBin,
      codexHome,
      runDir,
      log: (l) => logs.push(l),
      spawn: fakeSpawn(behavior, runs),
      ...extra,
    });
  }

  it("builds locked-down codex arguments and a minimal environment", () => {
    const args = codexArgs("/w", "A red fox", "16:9", ["/w/reference-1.png"]);
    expect(args.slice(0, 2)).toEqual(["exec", "--skip-git-repo-check"]);
    for (const flag of ["--ephemeral", "--ignore-user-config", "--ignore-rules", "--json"]) expect(args).toContain(flag);
    expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
    for (const f of DISABLED_FEATURES) expect(args).toContain(f);
    expect(args[args.indexOf("--image") + 1]).toBe("/w/reference-1.png");
    expect(args.indexOf("--image")).toBeLessThan(args.indexOf("--cd"));
    const instruction = args.at(-1)!;
    expect(instruction).toMatch(/^\$imagegen Generate exactly one image in landscape format 16:9\. Use the attached image/);
    expect(instruction.endsWith("\n\nA red fox")).toBe(true);
    expect(codexArgs("/w", "x", "9:16").at(-1)).toMatch(/portrait format 9:16\. Do not/);
    expect(codexArgs("/w", "x", "1:1").at(-1)).toMatch(/square format 1:1/);
    expect(Object.keys(codexEnv("/h", "/h/codex")).sort()).toEqual(["CODEX_HOME", "HOME", "LANG", "NO_COLOR", "PATH"]);
  });

  it("classifies failures, threads and formats", () => {
    expect(classifyFailure("ERROR: You've hit your usage limit")).toBe("quota");
    expect(classifyFailure("401 Unauthorized")).toBe("not_logged_in");
    expect(classifyFailure("something else")).toBe("codex");
    expect(threadIdFrom(`noise\n{"type":"thread.started","thread_id":"${THREAD}"}\n`)).toBe(THREAD);
    expect(threadIdFrom('{"type":"thread.started","thread_id":"../../etc"}')).toBeNull();
    expect(sniffImageFormat(PNG)).toBe("png");
    expect(sniffImageFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(sniffImageFormat(Buffer.from("not an image"))).toBeNull();
  });

  it("finds the run's image, falling back to the newest one", () => {
    const home = path.join(root, "h");
    expect(findGeneratedImage(home, THREAD)).toBeNull();
    fs.mkdirSync(path.join(home, "generated_images", "other"), { recursive: true });
    fs.writeFileSync(path.join(home, "generated_images", "other", "a.png"), PNG);
    expect(findGeneratedImage(home, THREAD)).toMatch(/other\/a\.png$/);
    fs.mkdirSync(path.join(home, "generated_images", THREAD));
    fs.writeFileSync(path.join(home, "generated_images", THREAD, "b.png"), PNG);
    expect(findGeneratedImage(home, THREAD)).toMatch(/b\.png$/);
  });

  it("writes back only a changed, valid login", () => {
    const fixed = path.join(codexHome, "auth.json");
    const tmp = path.join(root, "tmp-auth.json");
    fs.copyFileSync(fixed, tmp);
    expect(persistRenewedAuth(tmp, fixed)).toBe(false);
    fs.writeFileSync(tmp, "not json");
    expect(persistRenewedAuth(tmp, fixed)).toBe(false);
    fs.writeFileSync(tmp, '{"tokens":{"refresh_token":"new"}}');
    expect(persistRenewedAuth(tmp, fixed)).toBe(true);
    expect(fs.readFileSync(fixed, "utf8")).toContain("new");
    expect(fs.statSync(fixed).mode & 0o777).toBe(0o600);
  });

  it("generates an image, keeps a renewed login and cleans up", async () => {
    const runs: FakeRun[] = [];
    const gen = generator((run) => {
      fs.writeFileSync(path.join(run.env.CODEX_HOME, "auth.json"), '{"tokens":{"refresh_token":"renewed"}}');
      return paints(run);
    }, runs);
    expect(gen.status()).toEqual({ installed: true, loggedIn: true });

    const img = await gen.generate({ prompt: "  A lighthouse  ", aspect: "4:3", references: [{ bytes: PNG }] });
    expect(img.format).toBe("png");
    expect(img.bytes.equals(PNG)).toBe(true);

    const [run] = runs;
    expect(run.args.at(-1)).toMatch(/landscape format 4:3\. Use the attached image.*\n\nA lighthouse$/s);
    expect(run.env.CODEX_HOME.startsWith(runDir)).toBe(true);
    expect(run.env).not.toHaveProperty("DECKMASTER_API_TOKEN");
    expect(fs.readFileSync(path.join(codexHome, "auth.json"), "utf8")).toContain("renewed");
    expect(fs.readdirSync(runDir)).toEqual([]);
    expect(logs.join("\n")).not.toContain("lighthouse");
  });

  it("reports setup problems before running codex", async () => {
    const runs: FakeRun[] = [];
    await expect(generator(paints, runs).generate({ prompt: "" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      generator(paints, runs).generate({ prompt: "x", references: [{ bytes: Buffer.from("nope") }] }),
    ).rejects.toMatchObject({ code: "invalid_input" });

    fs.rmSync(path.join(codexHome, "auth.json"));
    await expect(generator(paints, runs).generate({ prompt: "x" })).rejects.toMatchObject({ code: "not_logged_in" });

    const missing = createCodexImageGenerator({ codexBin: path.join(root, "nope"), codexHome, spawn: fakeSpawn(paints, runs) });
    expect(missing.status()).toEqual({ installed: false, loggedIn: false });
    await expect(missing.generate({ prompt: "x" })).rejects.toMatchObject({ code: "not_installed" });
    expect(runs).toHaveLength(0);
  });

  it("maps codex failures to error codes", async () => {
    await expect(
      generator(() => ({ code: 1, stderr: "Error: usage limit reached" })).generate({ prompt: "x" }),
    ).rejects.toMatchObject({ code: "quota", status: 429 });
    await expect(
      generator(() => ({ code: 0, stdout: '{"type":"turn.completed"}\n' })).generate({ prompt: "x" }),
    ).rejects.toMatchObject({ code: "no_image" });
    await expect(
      generator(() => ({ code: 0, stdout: '{"type":"error","message":"401 Unauthorized"}\n' })).generate({ prompt: "x" }),
    ).rejects.toMatchObject({ code: "not_logged_in" });
    await expect(generator(() => ({ hang: true }), [], { timeoutMs: 20 }).generate({ prompt: "x" })).rejects.toMatchObject({
      code: "timeout",
    });
    const err = await generator(() => ({ code: 1 }))
      .generate({ prompt: "x" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ImageGenError);
    expect(fs.readdirSync(runDir)).toEqual([]);
  });

  it("runs one generation at a time and stops on abort", async () => {
    const runs: FakeRun[] = [];
    const releases: Array<() => void> = [];
    const gen = generator(
      (run) =>
        new Promise<Outcome>((resolve) => {
          releases.push(() => resolve(paints(run)));
        }),
      runs,
    );
    const a = gen.generate({ prompt: "a" });
    const b = gen.generate({ prompt: "b" });
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toHaveLength(1);
    releases[0]();
    await a;
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toHaveLength(2);
    releases[1]();
    await b;

    const ctrl = new AbortController();
    const hanging = generator(() => ({ hang: true }));
    const p = hanging.generate({ prompt: "x", signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 10);
    await expect(p).rejects.toMatchObject({ code: "aborted" });
  });
});
