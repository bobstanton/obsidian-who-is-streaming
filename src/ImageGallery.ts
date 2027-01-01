import { type App, Modal } from "obsidian";
import { peoplePager } from "./castBrowser";

type Images = Record<string, string[]>;

export function showImages(app: App, title: string, load: () => Promise<Images>) {
  const modal = new Modal(app);
  const el = modal.contentEl;

  modal.setTitle(title);
  el.createEl("small", { text: "Loading images...", attr: { role: "status" } });
  modal.onClose = () => el.empty();
  modal.open();
  void load().then(images => {
    if (!el.isConnected) return;
    el.empty();
    const groups = Object.entries(images).filter(([, urls]) => urls.length);

    if (!groups.length) {
      el.setText("No images available.");

      return;
    }

    const stage = el.createDiv({ cls: "wis-gallery" });
    const controls = el.createDiv({ cls: "wis-controls wis-gallery-controls" });
    const { count, previous, next } = peoplePager(controls);
    let index = 0;
    let [label, urls] = groups[0];

    previous.after(count);

    function draw(position: number) {
      index = (position + urls.length) % urls.length;
      stage.empty();
      const text = (index + 1) + " of " + urls.length;
      const img = stage.createEl("img", { attr: { alt: title + " · " + label + " " + text } });

      img.onerror = () => {
        if (stage.contains(img)) stage.setText("Could not load this image.");
      };

      img.src = urls[index];
      count.setText(text);
      previous.hidden = next.hidden = urls.length < 2;
    }

    if (groups.length > 1) {
      const select = controls.createEl("select", { cls: "dropdown", attr: { "aria-label": "Image type" } });

      controls.prepend(select);
      for (const [name] of groups) select.createEl("option", { text: name });

      select.onchange = () => {
        [label, urls] = groups[select.selectedIndex];
        draw(0);
      };
    }

    previous.onclick = () => draw(index - 1);
    next.onclick = () => draw(index + 1);

    for (const [key, button] of [["ArrowLeft", previous], ["ArrowRight", next]] as const) {
      modal.scope.register([], key, evt => {
        if (evt.target === controls.querySelector("select") || button.hidden) return;
        button.click();

        return false;
      });
    }

    let start: Touch | undefined;

    stage.ontouchstart = evt => {
      start = evt.touches.length === 1 ? evt.touches[0] : undefined;
    };

    stage.ontouchend = evt => {
      if (!start || urls.length < 2) return;
      const end = evt.changedTouches[0];
      const dx = end.clientX - start.clientX;

      if (Math.abs(dx) > Math.max(40, Math.abs(end.clientY - start.clientY))) draw(index + (dx < 0 ? 1 : -1));
      start = undefined;
    };

    draw(0);
  }).catch(() => {
    if (el.isConnected) el.setText("Could not load images.");
  });
}
