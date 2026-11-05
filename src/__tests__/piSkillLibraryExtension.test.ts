import { createLibraryReport } from "../createLibraryReport.js";
import { renderLibraryReport } from "../renderLibraryReport.js";
import { replaceHomeDirectoryWithTilde } from "../replaceHomeDirectoryWithTilde.js";
import type { ILibraryReportDetails } from "../types.js";
import {
  DefaultResourceLoader,
  ExtensionRunner,
  ModelRegistry,
  ModelRuntime,
  SessionManager,
  getAgentDir,
  initTheme,
  keyHint,
  keyText,
} from "@earendil-works/pi-coding-agent";
import type { ExtensionActions, ExtensionError, MessageRenderer } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import piSkillLibraryExtension from "../piSkillLibraryExtension.js";
import { writeSkill } from "./helpers.js";

type ReportRenderCase = [Parameters<MessageRenderer>[0]["content"], string];
const messageType = "pi-skill-library.message";
let projectDir = "";
let libraryRoot = "";
let runner: ExtensionRunner;
let messages: Parameters<ExtensionActions["sendUserMessage"]>[];
let reports: Parameters<ExtensionActions["sendMessage"]>[0][];
let errors: ExtensionError[];
let idle = true;

beforeEach(async () => {
  projectDir = await mkdtemp(path.join(tmpdir(), "pi-library-behavior-"));
  libraryRoot = path.join(projectDir, ".pi/skills-library");
  await mkdir(path.join(projectDir, ".git"));
  initTheme("dark", false);
  messages = [];
  reports = [];
  errors = [];
  idle = true;
  const loader = new DefaultResourceLoader({
    cwd: projectDir,
    agentDir: getAgentDir(),
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [piSkillLibraryExtension],
  });
  await loader.reload();
  const result = loader.getExtensions();
  expect(result.errors).toEqual([]);
  result.runtime.sendUserMessage = (...args) => {
    messages.push(args);
  };
  result.runtime.sendMessage = (message) => {
    reports.push(message);
  };
  const modelRuntime = await ModelRuntime.create({
    refreshOnCreate: false,
    allowModelNetwork: false,
    modelsPath: null,
  });
  runner = new ExtensionRunner(
    result.extensions,
    result.runtime,
    projectDir,
    SessionManager.inMemory(projectDir),
    new ModelRegistry(modelRuntime),
  );
  runner.bindCore(result.runtime, {
    getModel: () => undefined,
    getScopedModels: () => [],
    isIdle: () => idle,
    isProjectTrusted: () => true,
    getSignal: () => undefined,
    abort: () => assert.fail("Unexpected abort"),
    hasPendingMessages: () => false,
    shutdown: () => assert.fail("Unexpected shutdown"),
    getContextUsage: () => undefined,
    compact: () => assert.fail("Unexpected compaction"),
    getSystemPrompt: () => "",
  });
  runner.setUIContext({ ...runner.getUIContext() });
  runner.onError((error) => {
    errors.push(error);
  });
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});

async function runCommand(name: string, args = ""): Promise<void> {
  const command = runner.getCommand(name);
  assert(command);
  await command.handler(args, runner.createCommandContext());
}

function expectedExpansion(name: string, args = ""): string {
  return `<skill name="${name}" location="${libraryRoot}/${name}/SKILL.md">\nReferences are relative to ${libraryRoot}/${name}.\n\nFollow the skill instructions.\n</skill>${args}`;
}

describe("native library commands", () => {
  test("registers discovered commands, reports at startup, and expands idle invocation", async () => {
    await writeSkill(libraryRoot, "release-notes");
    await runner.emit({ type: "session_start", reason: "startup" });
    const command = runner.getCommand("library:release-notes");
    assert(command);
    expect(command.description).toBe("Instructions for release-notes.");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ customType: messageType, display: true });
    const report = reports[0];
    assert(report && typeof report.content === "string");
    expect(report.content.replaceAll(projectDir, "<project>")).toBe(
      "[@alexgorbatchev/pi-skill-library]\n  project settings\n    <project>/.pi/skills-library\n      /library:release-notes",
    );
    await runCommand("library:release-notes", "  Review this change  ");
    expect(messages).toEqual([[expectedExpansion("release-notes", "\n\nReview this change")]]);
  });

  test("queues busy commands as follow-ups", async () => {
    idle = false;
    await writeSkill(libraryRoot, "release-notes");
    await runner.emit({ type: "session_start", reason: "startup" });
    await runCommand("library:release-notes");
    expect(messages).toEqual([[expectedExpansion("release-notes"), { deliverAs: "followUp" }]]);
  });

  test("transforms input commands with arguments and leaves other input alone", async () => {
    await writeSkill(libraryRoot, "release-notes");
    expect(await runner.emitInput("/library:release-notes   Added context  ", undefined, "interactive")).toEqual({
      action: "transform",
      text: expectedExpansion("release-notes", "\n\nAdded context"),
    });
    expect(await runner.emitInput("/library:release-notes", undefined, "interactive")).toEqual({
      action: "transform",
      text: expectedExpansion("release-notes"),
    });
    expect(await runner.emitInput("Regular input", undefined, "interactive")).toEqual({ action: "continue" });
    expect(await runner.emitInput("/library: ", undefined, "interactive")).toEqual({ action: "continue" });
  });

  test("handles unknown input with available names", async () => {
    await writeSkill(libraryRoot, "release-notes");
    expect(await runner.emitInput("/library:unknown", undefined, "interactive")).toEqual({ action: "handled" });
    expect(reports).toEqual([
      {
        customType: messageType,
        content: "Unknown library skill: unknown. Available library skills: release-notes",
        display: true,
        details: { level: "error" },
      },
    ]);
  });

  test("handles an unknown skill in an empty library", async () => {
    expect(await runner.emitInput("/library:unknown", undefined, "interactive")).toEqual({ action: "handled" });
    expect(reports).toEqual([
      {
        customType: messageType,
        content: "Unknown library skill: unknown. No library skills are currently available.",
        display: true,
        details: { level: "error" },
      },
    ]);
  });

  test("keeps empty startup quiet but reports empty libraries on explicit request", async () => {
    await runner.emit({ type: "session_start", reason: "startup" });
    expect(reports).toEqual([]);
    await runCommand("pi-skill-library");
    expect(reports).toEqual([
      {
        customType: messageType,
        content: "No library skills were discovered.",
        display: true,
        details: { level: "info" },
      },
    ]);
  });

  test("refreshes discovery on session changes and reports stale commands", async () => {
    await writeSkill(libraryRoot, "release-notes");
    await runner.emit({ type: "session_start", reason: "startup" });
    reports = [];
    await rm(libraryRoot, { recursive: true, force: true });
    await runner.emit({ type: "session_before_fork", entryId: "entry", position: "at" });
    await runCommand("library:release-notes");
    expect(reports).toEqual([
      {
        customType: messageType,
        content: "Library skill is no longer available: release-notes. Run /reload if discovery changed.",
        display: true,
        details: { level: "error" },
      },
    ]);
    expect(messages).toEqual([]);
    runner.setUIContext();
    reports = [];
    await runCommand("library:release-notes");
    expect(reports).toEqual([]);
  });

  test("suppresses reports after a new session and in headless mode", async () => {
    await writeSkill(libraryRoot, "release-notes");
    await runner.emit({ type: "session_start", reason: "new" });
    expect(reports).toEqual([]);
    runner.setUIContext();
    await runner.emit({ type: "session_start", reason: "reload" });
    await runCommand("pi-skill-library");
    expect(await runner.emitInput("/library:unknown", undefined, "rpc")).toEqual({ action: "handled" });
    expect(reports).toEqual([]);
  });
});

describe("message rendering", () => {
  test.each<ReportRenderCase>([
    ["Information", "Information"],
    [
      [
        { type: "text", text: "Text" },
        { type: "image", data: "AA==", mimeType: "image/png" },
      ],
      "Text\n[non-text content omitted]",
    ],
  ])("renders plain and mixed content", (content, expected) => {
    const renderer = runner.getMessageRenderer(messageType);
    assert(renderer);
    const component = renderer(
      { role: "custom", customType: messageType, content, display: true, timestamp: 1 },
      { expanded: false, outputPad: 0, keyHint, keyText },
      runner.getUIContext().theme,
    );
    assert(component);
    expect(
      component
        .render(120)
        .map((line) => Bun.stripANSI(line).trimEnd())
        .join("\n"),
    ).toBe(expected);
  });

  test("renders error details and omits empty messages", () => {
    const renderer = runner.getMessageRenderer(messageType);
    assert(renderer);
    const options = { expanded: false, outputPad: 0, keyHint, keyText };
    const component = renderer(
      {
        role: "custom",
        customType: messageType,
        content: "Unavailable",
        details: { level: "error" },
        display: true,
        timestamp: 1,
      },
      options,
      runner.getUIContext().theme,
    );
    assert(component);
    expect(
      component
        .render(120)
        .map((line) => Bun.stripANSI(line).trimEnd())
        .join("\n"),
    ).toBe("Unavailable");
    expect(
      renderer(
        { role: "custom", customType: messageType, content: "", display: true, timestamp: 1 },
        options,
        runner.getUIContext().theme,
      ),
    ).toBeUndefined();
  });

  test("renders structured startup report details", async () => {
    await writeSkill(libraryRoot, "release-notes");
    await runner.emit({ type: "session_start", reason: "startup" });
    const report = reports[0];
    const renderer = runner.getMessageRenderer(messageType);
    assert(report && renderer);
    const component = renderer(
      { ...report, role: "custom", timestamp: 1 },
      { expanded: false, outputPad: 0, keyHint, keyText },
      runner.getUIContext().theme,
    );
    assert(component);
    expect(
      component
        .render(240)
        .map((line) => Bun.stripANSI(line).trimEnd())
        .join("\n")
        .replaceAll(projectDir, "<project>"),
    ).toBe(
      "[@alexgorbatchev/pi-skill-library]\n  project settings\n    <project>/.pi/skills-library\n      /library:release-notes",
    );
  });
});

test("groups and sorts roots by scope, abbreviates home paths, and includes diagnostics", () => {
  const theme = runner.getUIContext().theme;
  const details: ILibraryReportDetails = {
    librarySummaries: [
      { libraryPath: "/temporary/library", scope: "temporary", skillNames: ["temporary-skill"] },
      { libraryPath: path.join(homedir(), "skills-library"), scope: "user", skillNames: ["global-skill"] },
      { libraryPath: "/project/z-library", scope: "project", skillNames: ["z-skill"] },
      { libraryPath: "/project/a-library", scope: "project", skillNames: ["a-skill", "b-skill"] },
    ],
    diagnostics: ["warning: A skill was ignored."],
  };
  const expected =
    "[@alexgorbatchev/pi-skill-library]\n  project settings\n    /project/a-library\n      /library:a-skill\n      /library:b-skill\n    /project/z-library\n      /library:z-skill\n  global settings\n    ~/skills-library\n      /library:global-skill\n  path\n    /temporary/library\n      /library:temporary-skill\n  diagnostics\n    warning: A skill was ignored.";
  expect(createLibraryReport(details)).toBe(expected);
  expect(Bun.stripANSI(renderLibraryReport(theme, details))).toBe(expected);
});

test("omits empty reports and retains standalone diagnostics", () => {
  const theme = runner.getUIContext().theme;
  expect(createLibraryReport({ librarySummaries: [], diagnostics: [] })).toBe("");
  expect(renderLibraryReport(theme, { librarySummaries: [], diagnostics: [] })).toBe("");
  const details = { librarySummaries: [], diagnostics: ["warning: Missing description."] };
  const expected = "[@alexgorbatchev/pi-skill-library]\n  diagnostics\n    warning: Missing description.";
  expect(createLibraryReport(details)).toBe(expected);
  expect(Bun.stripANSI(renderLibraryReport(theme, details))).toBe(expected);
});

test("abbreviates the home directory without changing unrelated paths or similar prefixes", () => {
  expect(replaceHomeDirectoryWithTilde(homedir())).toBe("~");
  expect(replaceHomeDirectoryWithTilde(path.join(homedir(), "nested/../skill"))).toBe("~/skill");
  expect(replaceHomeDirectoryWithTilde(`${homedir()}-other/skill`)).toBe(`${homedir()}-other/skill`);
  expect(replaceHomeDirectoryWithTilde("/unrelated/skill")).toBe("/unrelated/skill");
});
