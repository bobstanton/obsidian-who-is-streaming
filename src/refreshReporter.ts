import { Notice } from "obsidian";
import { Outcome, failed } from "./outcome";

export class RefreshReporter {
  private progress: Notice | null;

  constructor(private readonly source?: string) {
    this.progress = new Notice("Refreshing...", 0);
  }

  pause(): void {
    this.progress?.hide();
    this.progress = null;
  }

  cancel(): void {
    this.pause();
  }

  done(outcome: Outcome): void {
    this.pause();
    if (outcome.status === "warning") new Notice(outcome.message, 10000);

    if (outcome.status === "failed") {
      const reason = this.source ? `${this.source} refresh failed.` : "Refresh failed.";

      new Notice(`${reason} ${outcome.message}`, 10000);
    }
  }

  fail(error: unknown, message?: string): void {
    console.error(`${this.source ?? "Who Is Streaming"} refresh failed:`, error);
    this.done(failed(message ?? describeError(error)));
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : "Unexpected error. See the developer console.";
}
