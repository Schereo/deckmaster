import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_DEBOUNCE_MS = 500;

interface RepoSyncState {
  timer: ReturnType<typeof setTimeout> | null;
  pendingMessages: string[];
  running: boolean;
  rerunRequested: boolean;
  activePromise: Promise<void> | null;
}

const repoStates = new Map<string, RepoSyncState>();

function getRepoState(resolvedDir: string): RepoSyncState {
  let state = repoStates.get(resolvedDir);
  if (!state) {
    state = {
      timer: null,
      pendingMessages: [],
      running: false,
      rerunRequested: false,
      activePromise: null,
    };
    repoStates.set(resolvedDir, state);
  }
  return state;
}

function buildCommitMessage(messages: string[]): string {
  const unique = Array.from(new Set(messages.map((m) => m.trim()).filter(Boolean)));
  if (unique.length === 0) return "deckmaster: update data";
  if (unique.length === 1) return unique[0];
  const summary = unique.slice(0, 3).join("; ");
  return unique.length > 3 ? `${summary} (+${unique.length - 3} more)` : summary;
}

async function hasGitDirectory(dir: string): Promise<boolean> {
  try {
    await fs.access(path.join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
}

async function executeGitSync(dir: string, message: string): Promise<void> {
  if (process.env.GIT_AUTOCOMMIT !== "true") {
    return;
  }
  if (!(await hasGitDirectory(dir))) {
    return;
  }

  const statusBefore = await execFileAsync("git", ["status", "--porcelain"], { cwd: dir });
  if (!statusBefore.stdout.trim()) {
    return;
  }

  await execFileAsync("git", ["add", "-A"], { cwd: dir });

  const statusStaged = await execFileAsync("git", ["status", "--porcelain"], { cwd: dir });
  if (!statusStaged.stdout.trim()) {
    return;
  }

  await execFileAsync("git", ["commit", "-m", message], { cwd: dir });

  if (process.env.GIT_AUTOPUSH === "true") {
    await execFileAsync("git", ["push"], { cwd: dir });
  }
}

async function drainRepoQueue(resolvedDir: string, state: RepoSyncState): Promise<void> {
  if (state.running) {
    state.rerunRequested = true;
    return state.activePromise ?? Promise.resolve();
  }

  state.running = true;
  const run = async (): Promise<void> => {
    try {
      while (state.pendingMessages.length > 0 || state.rerunRequested) {
        state.rerunRequested = false;
        const batch = state.pendingMessages.splice(0, state.pendingMessages.length);
        const commitMessage = buildCommitMessage(batch);
        try {
          await executeGitSync(resolvedDir, commitMessage);
        } catch (err) {
          console.error(`[git-sync] Failed to sync ${resolvedDir}:`, err);
        }
      }
    } finally {
      state.running = false;
      state.activePromise = null;
    }
  };

  state.activePromise = run();
  return state.activePromise;
}

/**
 * Schedules a debounced, serialized git add/commit (and optional push) for
 * `dataDir` when `GIT_AUTOCOMMIT=true`. All errors are caught and logged so
 * HTTP requests never fail.
 */
export function scheduleGitCommit(dataDir: string, message: string): void {
  if (process.env.GIT_AUTOCOMMIT !== "true") {
    return;
  }

  const resolvedDir = path.resolve(dataDir);
  const state = getRepoState(resolvedDir);
  state.pendingMessages.push(message);

  if (state.timer) {
    clearTimeout(state.timer);
  }

  state.timer = setTimeout(() => {
    state.timer = null;
    void drainRepoQueue(resolvedDir, state);
  }, DEFAULT_DEBOUNCE_MS);
  state.timer.unref?.();
}

/**
 * Immediately flushes any pending debounced git commit for `dataDir` (or all
 * tracked directories if omitted). Useful for graceful shutdown or tests.
 */
export async function flushGitCommits(dataDir?: string): Promise<void> {
  const targets = dataDir
    ? [[path.resolve(dataDir), repoStates.get(path.resolve(dataDir))] as const]
    : Array.from(repoStates.entries());

  for (const [resolvedDir, state] of targets) {
    if (!state) continue;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (state.pendingMessages.length > 0 || state.running) {
      await drainRepoQueue(resolvedDir, state);
    }
  }
}
