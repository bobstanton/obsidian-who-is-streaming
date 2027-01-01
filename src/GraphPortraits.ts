import type { GraphLink, GraphNode } from "./castGraphModel";
import type { Person } from "./People";
import type { PeopleData } from "./peopleData";
import type { Identity } from "./titleId";

export class GraphPortraits {
  readonly urls = new Map<GraphNode, string>();
  private credits = new Map<GraphNode, GraphLink[]>();
  private pending = new Set<GraphNode>();
  private active = 0;

  constructor(links: GraphLink[], private data: PeopleData, private redraw: () => void) {
    for (const link of links) {
      const title = link.target.identity;

      if (!title || !data.canLoadPhotos(title)) continue;
      const credits = this.credits.get(link.source) ?? [];

      if (credits.length < 2) credits.push(link);
      this.credits.set(link.source, credits);
    }
  }

  load(visible: GraphNode[]) {
    if (this.active >= 3 || !this.credits.size) return;
    const batches = new Map<Identity, Map<Person, GraphNode>>();

    for (const node of visible) {
      if (this.pending.has(node)) continue;
      const credits = this.credits.get(node);
      const link = credits?.[0];
      const title = link?.target.identity;

      if (!credits || !link || !title) continue;
      if (!batches.has(title) && this.active + batches.size >= 3) continue;
      const batch = batches.get(title) ?? new Map<Person, GraphNode>();

      batch.set({ name: node.label, director: link.role === "director" }, node);
      batches.set(title, batch);
      this.pending.add(node);
      credits.shift();
      if (!credits.length) this.credits.delete(node);
    }

    for (const [title, batch] of batches) {
      this.active++;
      void this.data.photos(title, [...batch.keys()], (person, match) => {
        const node = batch.get(person);

        if (!node || !match.image) return;
        this.urls.set(node, match.image);
        this.credits.delete(node);
      }).catch(() => undefined).finally(() => {
        this.active--;
        for (const node of batch.values()) this.pending.delete(node);
        this.redraw();
      });
    }
  }
}
