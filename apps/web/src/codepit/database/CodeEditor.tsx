import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { PostgreSQL, sql, type SQLNamespace } from "@codemirror/lang-sql";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  Compartment,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { type RefObject, useEffect, useImperativeHandle, useRef } from "react";

export type EditorLanguage = "sql" | "json" | "plain";
export interface CodeEditorHandle {
  /** The selected text, or null; and where the cursor is. */
  readonly selection: () => {
    readonly text: string | null;
    readonly start: number;
    readonly at: number;
  };
  readonly insert: (text: string) => void;
  /** Underlines the place an error is about; null takes the line away. */
  readonly mark: (position: number | null) => void;
  readonly focus: () => void;
}

const markAt = StateEffect.define<number | null>();
const errorMark = Decoration.mark({
  class: "underline decoration-wavy decoration-destructive underline-offset-4",
});
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (before, transaction) => {
    // Whoever types is already on it.
    let value = transaction.docChanged ? Decoration.none : before;
    for (const effect of transaction.effects) {
      if (!effect.is(markAt)) continue;
      value = Decoration.none;
      if (effect.value === null || transaction.newDoc.length === 0) continue;
      const from = Math.min(effect.value, transaction.newDoc.length - 1);
      const word = /^[\w$."]+/.exec(transaction.newDoc.sliceString(from, from + 60));
      const to = Math.min(transaction.newDoc.length, from + Math.max(1, word?.[0].length ?? 1));
      value = Decoration.set([errorMark.range(from, to)]);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const mix = (color: string) => `color-mix(in oklab, var(${color}) 75%, var(--color-foreground))`;
const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: mix("--color-primary"), fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: mix("--color-success") },
  { tag: [tags.number, tags.bool, tags.null], color: mix("--color-warning") },
  { tag: tags.comment, color: "var(--color-muted-foreground)", fontStyle: "italic" },
  { tag: [tags.typeName, tags.propertyName], color: mix("--color-info") },
]);
const looks = EditorView.theme({
  "&": { height: "100%", fontSize: "12.5px", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--color-foreground)" },
  ".cm-cursor": { borderLeftColor: "var(--color-foreground)" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--color-muted-foreground)",
    border: "none",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in oklab, var(--color-accent) 45%, transparent)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { backgroundColor: "color-mix(in oklab, var(--color-primary) 28%, transparent)" },
  ".cm-tooltip": {
    backgroundColor: "var(--color-popover)",
    color: "var(--color-popover-foreground)",
    border: "1px solid var(--color-border)",
    borderRadius: "8px",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--color-accent)",
    color: "var(--color-accent-foreground)",
  },
});

const languageOf = (language: EditorLanguage, schema: SQLNamespace | undefined): Extension =>
  language === "sql"
    ? sql({
        dialect: PostgreSQL,
        defaultSchema: "public",
        ...(schema === undefined ? {} : { schema }),
      })
    : language === "json"
      ? json()
      : [];

export function CodeEditor(props: {
  readonly label: string;
  /** The text to start with; the editor owns it from then on. */
  readonly initial: string;
  readonly language: EditorLanguage;
  readonly schema?: SQLNamespace | undefined;
  readonly readOnly?: boolean;
  readonly hint?: string;
  readonly onChange?: (text: string) => void;
  /** Ctrl+Enter, and Ctrl+Shift+Enter for everything. */
  readonly onRun?: (all: boolean) => void;
  readonly onSave?: () => void;
  readonly handle?: RefObject<CodeEditorHandle | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const language = useRef(new Compartment());
  const latest = useRef(props);
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- CodeMirror calls back outside React
  useEffect(() => {
    latest.current = props;
  });

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- CodeMirror owns the DOM below this element
  useEffect(() => {
    if (host.current === null) return;
    const { initial, label, hint, readOnly } = latest.current;
    const run = (all: boolean) => () => {
      latest.current.onRun?.(all);
      return latest.current.onRun !== undefined;
    };
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          keymap.of([
            { key: "Mod-Enter", run: run(false) },
            { key: "Mod-Shift-Enter", run: run(true) },
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                latest.current.onSave?.();
                return true;
              },
            },
          ]),
          lineNumbers(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          syntaxHighlighting(colors),
          looks,
          marks,
          language.current.of(languageOf(latest.current.language, latest.current.schema)),
          EditorView.contentAttributes.of({ "aria-label": label }),
          ...(hint === undefined ? [] : [placeholder(hint)]),
          ...(readOnly === true ? [EditorState.readOnly.of(true)] : []),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            ...completionKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) latest.current.onChange?.(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- hands the loaded tables to CodeMirror
  useEffect(() => {
    view.current?.dispatch({
      effects: language.current.reconfigure(languageOf(props.language, props.schema)),
    });
  }, [props.language, props.schema]);

  useImperativeHandle(props.handle, () => ({
    selection: () => {
      const { main } = view.current!.state.selection;
      return {
        text: main.empty ? null : view.current!.state.sliceDoc(main.from, main.to),
        start: main.from,
        at: main.head,
      };
    },
    insert: (text) => {
      const editor = view.current!;
      editor.dispatch(editor.state.replaceSelection(text));
      editor.focus();
    },
    mark: (position) =>
      view.current?.dispatch({
        effects: markAt.of(position),
        ...(position === null
          ? {}
          : {
              selection: { anchor: Math.min(position, view.current.state.doc.length) },
              scrollIntoView: true,
            }),
      }),
    focus: () => view.current?.focus(),
  }));

  return <div ref={host} className="min-h-0 min-w-0 flex-1 overflow-hidden" />;
}
