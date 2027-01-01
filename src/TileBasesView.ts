import { BasesView, type QueryController } from "obsidian";
import { isRecord } from "./frontmatterUtils";

export abstract class TileBasesView extends BasesView {
  private pendingScroll?: number;

  constructor(controller: QueryController, readonly scrollEl: HTMLElement) {
    super(controller);
  }

  getEphemeralState() {
    return { scrollTop: this.pendingScroll ?? this.scrollEl.scrollTop };
  }

  setEphemeralState(state: unknown) {
    if (!isRecord(state) || typeof state.scrollTop !== "number") return;
    this.pendingScroll = state.scrollTop;
    this.restoreScroll();
  }

  protected restoreScroll() {
    if (this.pendingScroll === undefined) return;
    this.scrollEl.win.requestAnimationFrame(() => {
      if (this.pendingScroll === undefined || !this.scrollEl.isConnected || !this.scrollEl.querySelector(".movie-card, .movie-poster-item")) return;
      this.scrollEl.scrollTop = this.pendingScroll;
      this.pendingScroll = undefined;
    });
  }
}
