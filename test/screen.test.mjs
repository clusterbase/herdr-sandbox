import assert from "node:assert/strict";
import { test } from "node:test";
import { detailLines } from "../src/screen.mjs";

const base =
  "https://console.clusterbase.ai/console/00000000-0000-4000-8000-000000000001";

test("every visible Console URL fragment opens the full destination", () => {
  for (const path of ["environments", "settings/account"]) {
    const url = base + "/" + path;
    for (const width of [30, 78, 100]) {
      const rows = detailLines([url], width, true);
      assert.equal(rows.length, Math.ceil(url.length / width));
      rows.forEach((row, i) => {
        const text = url.slice(i * width, (i + 1) * width);
        assert.equal(row, `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`);
      });
    }
  }
});

test("ordinary details and terminal control characters stay plain text", () => {
  const rows = detailLines(
    ["hello world", base + "/bad\x07link", base + "/bad\x1b\\link"],
    8,
    true,
  );
  assert.equal(
    rows.join(""),
    "hello world" + base + "/bad link" + base + "/bad \\link",
  );
});

test("environment prompt shows the short link until the full URL is requested", async () => {
  const { consolePrompt } = await import("../src/environments.mjs");
  const url = base + "/environments";
  const actions = ["url", "url", "refresh"];
  const result = await consolePrompt(
    (title, options, config) => {
      assert.equal(config.consoleLink, url);
      const expanded = actions.length === 2;
      assert.deepEqual(config.details, expanded ? [url] : []);
      assert.equal(options[2].label, expanded ? "Hide URL" : "Show full URL");
      return actions.shift();
    },
    url,
    false,
  );
  assert.equal(result, "refresh");
});

test("Copy link forwards the complete URL only on request and focuses refresh", async () => {
  const { consolePrompt } = await import("../src/environments.mjs");
  const url = base + "/environments";
  const writes = [];
  const choose = (_, options, config) => {
    assert.equal(options[0].label, "Copy link");
    assert.equal(config.initial, writes.length ? "refresh" : "copy");
    return config.initial;
  };
  const result = await consolePrompt(choose, url, false, {
    write: (data) => writes.push(data),
  });
  assert.equal(result, "refresh");
  assert.deepEqual(writes, [
    `\x1b]52;c;${Buffer.from(url).toString("base64")}\x07`,
  ]);
});
