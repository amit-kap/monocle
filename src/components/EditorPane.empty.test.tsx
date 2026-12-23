import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorPane } from "./EditorPane";
import { useStore } from "../store/useStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => useStore.setState({ activePath: null, activeContent: "" }));

it("opens with no note, and then takes one", async () => {
  useStore.setState({ activePath: null, activeContent: "" });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<EditorPane />));
  expect(container.querySelector("#note-panel")).not.toBeNull();
  expect(container.querySelector(".tiptap")).toBeNull();

  await act(async () => {
    useStore.setState((s) => ({ activePath: "/p/a.md", activeContent: "hello\n", loadId: s.loadId + 1 }));
  });
  expect(container.querySelector(".tiptap")!.textContent).toContain("hello");
  act(() => root.unmount());
  container.remove();
});
