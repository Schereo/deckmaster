import { MAX_DECK_TAG_LENGTH, MAX_DECK_TAGS } from "../../shared/schema.js";
import { normalizeTags } from "../../shared/utils.js";
import { icon } from "./icons.js";

export interface TagInput {
  el: HTMLElement;
  /** Current tags, including any text still sitting in the field. */
  getTags(): string[];
  focus(): void;
}

/**
 * A tag editor: chips plus a text field. Enter or a comma adds a tag, Backspace
 * in the empty field removes the last one, and known tags can be added with a
 * click from the suggestion row underneath.
 */
export function createTagInput(options: {
  initial: string[];
  /** Tags already used on other decks, offered for one-click reuse. */
  suggestions: string[];
  inputId: string;
}): TagInput {
  let tags = normalizeTags(options.initial);

  const el = document.createElement("div");
  el.className = "dm-ui-tag-input";

  const field = document.createElement("div");
  field.className = "dm-ui-tag-field";

  const input = document.createElement("input");
  input.id = options.inputId;
  input.type = "text";
  input.className = "dm-ui-tag-text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.maxLength = MAX_DECK_TAG_LENGTH;

  const suggestEl = document.createElement("div");
  suggestEl.className = "dm-ui-tag-suggest";

  const has = (tag: string): boolean => tags.some((t) => t.toLowerCase() === tag.toLowerCase());

  const add = (raw: string): void => {
    // Pasted text may carry several comma-separated tags at once.
    tags = normalizeTags([...tags, ...raw.split(",")])
      .map((t) => t.slice(0, MAX_DECK_TAG_LENGTH))
      .slice(0, MAX_DECK_TAGS);
  };

  const commitPending = (): void => {
    if (!input.value.trim()) return;
    add(input.value);
    input.value = "";
  };

  const render = (): void => {
    field.querySelectorAll(".dm-ui-tag-chip").forEach((chip) => chip.remove());
    for (const tag of tags) {
      const chip = document.createElement("span");
      chip.className = "dm-ui-tag-chip";
      const label = document.createElement("span");
      label.textContent = tag;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove tag ${tag}`);
      remove.innerHTML = icon("x", 12);
      remove.addEventListener("click", () => {
        tags = tags.filter((t) => t !== tag);
        render();
        input.focus();
      });
      chip.append(label, remove);
      field.insertBefore(chip, input);
    }

    const full = tags.length >= MAX_DECK_TAGS;
    input.placeholder = full ? "" : tags.length === 0 ? "Work, Volt, Private…" : "Add a tag";
    input.disabled = full;

    const typed = input.value.trim().toLowerCase();
    const open = full
      ? []
      : options.suggestions.filter((s) => !has(s) && (!typed || s.toLowerCase().includes(typed)));
    suggestEl.innerHTML = "";
    suggestEl.hidden = open.length === 0;
    for (const tag of open.slice(0, 12)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dm-ui-card-tag";
      btn.textContent = tag;
      // Keep focus in the field, so half-typed text is not committed as a tag
      // by the blur that a click would otherwise cause.
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        add(tag);
        input.value = "";
        render();
        input.focus();
      });
      suggestEl.appendChild(btn);
    }
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      // With nothing typed, Enter falls through and submits the form.
      if (e.key === "Enter" && !input.value.trim()) return;
      e.preventDefault();
      commitPending();
      render();
    } else if (e.key === "Backspace" && !input.value && tags.length > 0) {
      e.preventDefault();
      tags = tags.slice(0, -1);
      render();
    }
  });
  input.addEventListener("input", () => {
    if (input.value.includes(",")) {
      commitPending();
    }
    render();
  });
  input.addEventListener("blur", () => {
    commitPending();
    render();
  });
  field.addEventListener("click", (e) => {
    if (e.target === field) input.focus();
  });

  field.appendChild(input);
  el.append(field, suggestEl);
  render();

  return {
    el,
    getTags: () => {
      commitPending();
      render();
      return [...tags];
    },
    focus: () => input.focus(),
  };
}
