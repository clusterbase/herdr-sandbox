import { Prompt, SelectPrompt, isCancel } from "@clack/core";
import { text } from "@clack/prompts";
import { styleText } from "node:util";

const clean = (s) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ");
function wrap(lines, width) {
  const chunks = new RegExp(".{1," + width + "}", "gu");
  return lines.flatMap((line) => clean(line).match(chunks) ?? []);
}
const dim = (s) => styleText("dim", s);
const screenWidth = () =>
  Math.min(78, Math.max(15, process.stdout.columns - 5));
const clear = () => process.stdout.write("\x1b[H\x1b[2J");
function frame(title, lines) {
  const width = screenWidth();
  const pad = " ".repeat(
    Math.max(0, Math.floor((process.stdout.columns - width) / 2)),
  );
  const top = Math.max(
    0,
    Math.floor((process.stdout.rows - lines.length - 4) / 2),
  );
  return (
    "\n".repeat(top) +
    [styleText("bold", clean(title).slice(0, width)), "", ...lines]
      .map((line) => pad + line)
      .join("\n")
  );
}
export function screen(workspace) {
  async function choose(
    message,
    options,
    {
      initial,
      details = [],
      footer = "",
      grid = false,
      requireFullDetails = false,
    } = {},
  ) {
    clear();
    const [heading, ...notes] = message.split("\n");
    const info = [...details, ...notes].filter(Boolean);

    if (grid && process.stdout.columns >= 65) {
      let row = Math.max(
          0,
          options.findIndex((o) => o.value === initial),
        ),
        column = 0;
      const prompt = new Prompt(
        {
          render() {
            if (this.state === "submit" || this.state === "cancel") return "";
            const list = options.map((o, i) => {
              const cols = [o.label, ...(o.cells || [])];
              return (
                (i === row ? " ❯ " : "   ") +
                cols
                  .map((v, j) => {
                    const cell = clean(v).slice(0, 18).padEnd(19);
                    return i === row && column === j
                      ? styleText("inverse", cell)
                      : j
                        ? dim(cell)
                        : cell;
                  })
                  .join("")
              );
            });
            return frame(heading, [
              dim("   Harness            Model              Effort"),
              "",
              ...list,
              "",
              dim("↑↓ Move   ←→ Configure   Enter Select   Esc Cancel"),
            ]);
          },
        },
        false,
      );
      prompt.on("cursor", (direction) => {
        if (["up", "down"].includes(direction)) {
          row =
            (row + options.length + (direction === "up" ? -1 : 1)) %
            options.length;
          column = 0;
        }
        if (options[row].cells && ["left", "right"].includes(direction))
          column = (column + (direction === "left" ? 2 : 1)) % 3;
      });
      prompt.on("key", (_, key) => {
        if (key.name === "tab" && options[row].cells) column = (column + 1) % 3;
      });
      const answer = await prompt.prompt();
      clear();
      if (isCancel(answer)) return;
      return column
        ? {
            action: options[row].value,
            field: column === 1 ? "model" : "effort",
          }
        : options[row].value;
    }
    let clipped = false;
    const menu = new SelectPrompt({
      options,
      initialValue: initial,
      render() {
        if (this.state === "submit" || this.state === "cancel") return "";
        const width = screenWidth();
        const visible = requireFullDetails ? wrap(info, width) : info;
        const rows = Math.max(1, process.stdout.rows - visible.length - 10);
        clipped =
          requireFullDetails &&
          (options.length > rows ||
            options.some((o) => o.label.length + 3 > width));
        if (clipped) return frame("Enlarge pane", ["Esc to go back"]);

        const start = Math.max(0, this.cursor - rows + 1);
        const list = options.slice(start, start + rows).map((o, i) => {
          const label = clean((o.key ? "[" + o.key + "] " : "") + o.label);
          const active = start + i === this.cursor;
          const hint = o.hint && width > 34 ? "  " + clean(o.hint) : "";
          const name = (active ? " ❯ " : "   ") + label;
          return (
            (active
              ? styleText(
                  "inverse",
                  name.slice(0, width).padEnd(Math.min(26, width)),
                )
              : name.slice(0, width).padEnd(Math.min(26, width))) +
            dim(hint.slice(0, Math.max(0, width - Math.max(26, name.length))))
          );
        });
        return frame(heading, [
          ...visible.map((line) => clean(line).slice(0, width)),
          ...(visible.length ? [""] : []),
          ...list,
          "",
          dim((footer || "↑↓ Move   Enter Select   Esc Back").slice(0, width)),
        ]);
      },
    });
    menu.on("key", (char, key) => {
      if (!char || key.ctrl || key.meta) return;
      const idx = options.findIndex((o) => o.key === char);
      if (idx >= 0) {
        menu.cursor = idx;
        menu.value = options[idx].value;
      }
    });
    const result = await menu.prompt();
    clear();
    return clipped || isCancel(result) ? undefined : result;
  }
  return {
    choose,

    progress(stage) {
      clear();
      console.log(frame("Clusterbase · " + workspace, [stage]));
    },
    async model(initialValue) {
      clear();
      const value = await text({
        message: "Model name or default",
        placeholder: "default",
        initialValue,
        validate: (v) =>
          !v || /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(v)
            ? undefined
            : "Enter a model name or default",
      });
      if (!isCancel(value)) return !value || value === "default" ? "" : value;
    },
    async review(title, lines, done = "Back") {
      const width = screenWidth();
      lines = wrap(lines, width);
      let pos = 0;
      for (;;) {
        const size = Math.max(1, process.stdout.rows - 14);
        const page = lines.slice(pos, pos + size);
        const move = await choose(
          title +
            " · " +
            (pos + 1) +
            "–" +
            (pos + page.length) +
            " of " +
            lines.length,
          [
            { value: "back", label: done },
            ...(pos + size < lines.length
              ? [{ value: "next", label: "Next page" }]
              : []),
            ...(pos ? [{ value: "prev", label: "Previous page" }] : []),
          ],
          { details: page },
        );
        if (!move || move === "back") return !!move;
        pos = move === "next" ? pos + size : Math.max(0, pos - size);
      }
    },
  };
}
