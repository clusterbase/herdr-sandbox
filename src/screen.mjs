import measure from "fast-string-truncated-width";
import { Prompt, SelectPrompt, isCancel } from "@clack/core";
import { text } from "@clack/prompts";
import { styleText } from "node:util";

const clean = (s) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ");
function wrap(lines, width) {
  const chunks = new RegExp(".{1," + width + "}", "gu");
  return lines.flatMap((line) => clean(line).match(chunks) ?? []);
}
const dim = (s) => styleText("dim", s);
const depth = process.stdout.getColorDepth?.() ?? 1;

function fit(value, limit) {
  const text = clean(value);
  const { index, width, ellipsed } = measure(text, { limit, ellipsis: "…" });
  return (
    text.slice(0, index) +
    (ellipsed ? "…" : "") +
    " ".repeat(limit - width - Number(ellipsed))
  );
}

function menuRow(option, active, width, nameWidth, column = 0) {
  const label = (option.key ? "[" + option.key + "] " : "") + option.label;
  let hint = option.hint || "";
  const hintWidth = width - nameWidth - 4;
  if (column && hintWidth >= 30) {
    const [model, effort] = option.cells;
    const field = (value, index) =>
      column === index ? "[" + value + "]" : value;
    const suffix = "   Effort " + field(effort, 2);
    const room =
      hintWidth - "Model ".length - suffix.length - (column === 1 ? 2 : 0);
    hint = "Model " + field(fit(model, room).trimEnd(), 1) + suffix;
  }
  const showHint = hint && hintWidth >= 10;
  const name =
    (active ? "› " : "  ") + fit(label, showHint ? nameWidth : width - 2);
  const summary = showHint ? "  " + fit(hint, hintWidth) : "";
  if (!active) return name + dim(summary);
  const line = styleText("bold", name) + summary;
  if (depth < 8) return styleText(["bgBlue", "white"], line);
  const colors =
    depth >= 24 ? "48;2;96;165;250;38;2;5;17;42" : "48;5;75;38;5;17";
  return "\x1b[" + colors + "m" + line + "\x1b[0m";
}

const screenWidth = () =>
  Math.min(78, Math.max(15, process.stdout.columns - 5));
const clear = () => process.stdout.write("\x1b[H\x1b[2J");
function launchSummary(summary, width, full) {
  const room = width - 13;
  return summary.flatMap(([label, value]) => {
    const parts = full ? wrap([value], room) : [fit(value, room).trimEnd()];
    return parts.map((part, i) => dim((i ? "" : label).padEnd(13)) + part);
  });
}

function frame(title, lines, launch) {
  const width = screenWidth();
  const room = width - title.length;
  const heading =
    styleText("bold", fit(title, width).trimEnd()) +
    (launch && room >= 5
      ? dim(fit(" · " + launch.workspace, room).trimEnd())
      : "");
  const pad = " ".repeat(
    Math.max(0, Math.floor((process.stdout.columns - width) / 2)),
  );
  const top = Math.max(
    0,
    Math.floor((process.stdout.rows - lines.length - 4) / 2),
  );
  return (
    "\n".repeat(top) +
    [heading, "", ...lines].map((line) => pad + line).join("\n")
  );
}
function harnessPicker(title, options, row, column) {
  const width = screenWidth();
  const lines = options.map((option, i) =>
    menuRow(option, i === row, width, 16, i === row ? column : 0),
  );
  const edit = options[row].cells ? "   ←→ Configure" : "";
  const verb = column ? "Edit" : "Select";
  return frame(title, [
    ...lines,
    "",
    dim(
      ("↑↓ Move" + edit + "   Enter " + verb + "   Esc Cancel").slice(0, width),
    ),
  ]);
}
export function screen(workspace) {
  async function choose(
    message,
    options,
    {
      initial,
      details = [],
      launch,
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
            return harnessPicker(heading, options, row, column);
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
        const visible = launch
          ? launchSummary(launch.summary, width, requireFullDetails)
          : (requireFullDetails ? wrap(info, width) : info).map((line) =>
              clean(line).slice(0, width),
            );
        const rows = Math.max(1, process.stdout.rows - visible.length - 7);
        clipped =
          requireFullDetails &&
          (process.stdout.rows < visible.length + 8 ||
            options.some((o) => o.label.length + 3 > width));
        if (clipped) return frame("Enlarge pane", ["Esc to go back"]);

        const start = Math.max(0, this.cursor - rows + 1);
        // Section titles are decoration. Keep every row reachable in short panes.
        const sections = options.filter((o) => o.section).length;
        const grouped = options.length + sections * 2 - 1 <= rows;
        const list = options
          .slice(start, start + rows)
          .flatMap((option, i) => [
            ...(grouped && option.section
              ? [...(i ? [""] : []), dim(option.section)]
              : []),
            menuRow(option, start + i === this.cursor, width, grid ? 16 : 24),
          ]);
        return frame(
          heading,
          [
            ...visible,
            ...(visible.length ? [""] : []),
            ...list,
            "",
            dim(
              (footer || "↑↓ Move   Enter Select   Esc Back").slice(0, width),
            ),
          ],
          launch,
        );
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
