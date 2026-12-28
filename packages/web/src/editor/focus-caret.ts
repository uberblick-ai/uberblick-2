import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

/**
 * For 200ms after focus, ProseMirror takes a caret at the document start for a
 * browser focus reset and moves it back. After a key press the caret is where
 * the person put it, for example with Home, so the first key ends that window.
 */
export const FocusCaret = Extension.create({
  name: "uberblickFocusCaret",
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        handleDOMEvents: {
          keydown: (view) => {
            // ProseMirror has no public setting for the window.
            (view as EditorView & { input: { lastFocus: number } }).input.lastFocus = 0;
            return false;
          },
        },
      },
    })];
  },
});
