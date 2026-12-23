import { Extension } from "@tiptap/core";

// `- a` above `- [ ] b` is one list to markdown-it. The editor has a list for
// bullets and a list for tasks, and a list holding both would open with an
// empty task in front, so it is split where the kind changes.
function splitMixedLists(element: HTMLElement): void {
  for (const list of element.querySelectorAll('ul[data-type="taskList"]')) {
    const isTask = (item: Element) => item.classList.contains("task-list-item");
    const items = [...list.children];
    if (items.every(isTask)) continue;
    let current: Element | null = null;
    let tasks = false;
    for (const item of items) {
      if (!current || isTask(item) !== tasks) {
        tasks = isTask(item);
        current = list.cloneNode(false) as Element;
        if (!tasks) {
          current.removeAttribute("data-type");
          current.classList.remove("contains-task-list");
        }
        list.before(current);
      }
      current.append(item);
    }
    list.remove();
  }
}

// tiptap-markdown builds its serializer state with only `hardBreakNodeName`, so
// prosemirror-markdown never receives the `tightLists` option. Bullet and
// ordered lists stay tight anyway because MarkdownTightLists registers a
// `tight` attribute on them — but that list omits `taskList`, so a task list
// has no `tight` attribute, the serializer falls back to an undefined option,
// and every task comes out separated by a blank line. That makes the list
// loose and churns the file on every save.
//
// Registering the same attribute for taskList fixes it, and keeps an author's
// genuinely loose task list loose: markdown-it wraps loose items in <p>, which
// parseHTML detects.
export const TaskListTight = Extension.create({
  name: "taskListTight",

  addStorage() {
    return { markdown: { parse: { updateDOM: splitMixedLists } } };
  },

  addGlobalAttributes() {
    return [
      {
        types: ["taskList"],
        attributes: {
          tight: {
            default: true,
            parseHTML: (element: HTMLElement) =>
              element.getAttribute("data-tight") === "true" ||
              !element.querySelector("p"),
            renderHTML: (attributes: Record<string, unknown>) => ({
              class: attributes.tight ? "tight" : null,
              "data-tight": attributes.tight ? "true" : null,
            }),
          },
        },
      },
    ];
  },
});