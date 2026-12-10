export type NotifyKind = "info" | "success" | "error";

export interface NotifyOptions {
  /** Messages with the same id update one toast instead of stacking new ones. */
  id?: string;
  /** 0–1: shown as a bar while the task runs. */
  progress?: number;
}

/** Shows a toast (main.ts showToast). */
export type Notify = (msg: string, kind?: NotifyKind, options?: NotifyOptions) => void;
