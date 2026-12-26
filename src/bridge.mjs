import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export function dimensions(output) {
  const { rows, columns: cols } = output;
  if (!rows || !cols) throw new Error("No terminal size available");
  return { rows, cols };
}

export async function bridge(
  terminal,
  attach,
  input = process.stdin,
  output = process.stdout,
) {
  const raw = input.isRaw;
  const stopped = new AbortController();
  let failure;
  let code = 0;
  const stop = () => {
    stopped.abort();
    terminal.detach();
  };
  const interrupt = (signal) => {
    code = { SIGTERM: 143, SIGHUP: 129, SIGINT: 130 }[signal];
    stop();
  };
  const fail = (error) => {
    failure = error;
    stop();
  };
  let resizing = false;
  let pendingSize;
  async function resize() {
    if (!output.rows || !output.columns || stopped.signal.aborted) return;
    pendingSize = dimensions(output);
    if (resizing) return;
    resizing = true;
    try {
      while (pendingSize && !stopped.signal.aborted) {
        const size = pendingSize;
        pendingSize = undefined;
        await terminal.resize(size);
      }
    } catch (error) {
      if (!stopped.signal.aborted) fail(error);
    } finally {
      resizing = false;
    }
  }
  async function send(bytes) {
    input.pause();
    const end = bytes.indexOf(0x1d);
    const data = end === -1 ? bytes : bytes.subarray(0, end);
    try {
      for (
        let pos = 0;
        pos < data.length && !stopped.signal.aborted;
        pos += 16384
      )
        await terminal.write(data.subarray(pos, pos + 16384));
      if (end !== -1) stop();
      if (!stopped.signal.aborted) input.resume();
    } catch (error) {
      if (!stopped.signal.aborted) fail(error);
    }
  }
  const signals = ["SIGTERM", "SIGHUP", "SIGINT"];
  for (const signal of signals) process.on(signal, interrupt);
  try {
    input.setRawMode(true);
    input.on("end", stop);
    input.on("data", send);
    input.resume();
    const size = dimensions(output);
    if (attach) {
      await terminal.resize({
        ...size,
        cols: size.cols === 1 ? 2 : size.cols - 1,
      });
      // Allow the TUI to observe the changed width before restoring it.
      // Back-to-back SIGWINCH notifications can collapse into one.
      await delay(250);
    }
    output.on("resize", resize);
    // Selection, provisioning and attachment may all outlast a pane resize.
    void resize();
    for await (const event of terminal) {
      if (event.type === "exit")
        return { code: event.exitCode, interrupted: false };
      if (!output.write(event.data)) {
        try {
          await once(output, "drain", { signal: stopped.signal });
        } catch (error) {
          if (!stopped.signal.aborted) throw error;
          break;
        }
      }
    }
    if (failure) throw failure;
    return { code, interrupted: code !== 0, detached: true };
  } finally {
    stopped.abort();
    input.off("data", send);
    input.off("end", stop);
    input.pause();
    output.off("resize", resize);
    for (const signal of signals) process.off(signal, interrupt);
    terminal.detach();
    input.setRawMode(Boolean(raw));
    // Leaving the alternate screen can restore the cursor above the shell's
    // final output, even if the agent already returned to the main screen.
    output.write(
      "\x1b[?1l\x1b>\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[?1049l\x1b[?7h\x1b[0m\x1b[?25h",
    );
    // Reset origin and scroll margins, then start the local menu on a clean screen.
    output.write("\x1b[?6l\x1b[r\x1b[H\x1b[2J");
  }
}
