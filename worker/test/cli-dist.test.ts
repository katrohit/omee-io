import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const root = "http://localhost:8787";

describe("cli distribution", () => {
  it("serves the CLI as javascript with its shebang", async () => {
    const r = await SELF.fetch(`${root}/omee.mjs`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("javascript");
    expect((await r.text()).startsWith("#!/usr/bin/env node")).toBe(true);
  });
  it("serves an installer pointing at this host", async () => {
    const r = await SELF.fetch(`${root}/install.sh`);
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(t.startsWith("#!/bin/sh")).toBe(true);
    expect(t).toContain(`${root}/omee.mjs`);
  });
  it("llms.txt no longer advertises npm", async () => {
    const t = await (await SELF.fetch(`${root}/llms.txt`)).text();
    expect(t).not.toContain("npm install");
    expect(t).toContain("/install.sh");
    expect(t).toContain("node omee.mjs login");
  });
  it("home page describes more than folders", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    expect(t).toContain("quizzes");
    expect(t).toContain("PDFs");
  });
  it("home has a copy-prompt button", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    expect(t).toContain("Copy prompt for your agent");
    expect(t).toContain("&copy; 2026 omee.io – tiny host for agents");
    expect(t).toContain('id="prompt"');
  });
  it("llms.txt documents a curl-only REST path", async () => {
    const t = await (await SELF.fetch(`${root}/llms.txt`)).text();
    expect(t).toContain("No Node? Use curl and the REST API");
    expect(t).toContain("/v1/auth/verify-code");
    expect(t).toContain("/v1/sites/my-page/finalize");
    expect(t).toContain("x-omee-upload");
  });
  it("home says what the prompt needs and links docs and an example site", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    expect(t).toContain("Claude Code, Codex, Cursor");
    expect(t).not.toContain("Node 20+");
    expect(t).toContain('<a href="/llms.txt">Docs</a>');
    expect(t).toContain('href="https://devtools.omee.io"');
    expect(t).not.toContain('href="/example"');
    expect((await SELF.fetch(`${root}/example`)).status).toBe(404);
  });
});
