import { afterEach, describe, expect, test } from "bun:test";
import assert from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import piSkillLibraryExtension from "../piSkillLibraryExtension.js";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

type ExtensionEventHandler = (event: unknown, ctx: ExtensionContext) => Promise<void>;

describe("piSkillLibraryExtension", () => {
  let projectDir = "";

  afterEach(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });

  test("registers a command for each project library skill on session start", async () => {
    projectDir = mkdtempSync(path.join(tmpdir(), "pi-skill-library-project-"));
    const skillDir = path.join(projectDir, ".pi", "skills-library", "release-notes");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: release-notes\ndescription: Draft release notes from merged changes.\n---\n\nWrite release notes.\n",
    );

    const handlers: Record<string, ExtensionEventHandler> = {};
    const registeredCommands: string[] = [];
    const sentMessageTypes: string[] = [];
    const mockPi = {
      registerMessageRenderer: () => {},
      sendMessage: (message: Parameters<ExtensionAPI["sendMessage"]>[0]) => {
        sentMessageTypes.push(message.customType);
      },
      registerCommand: (name: string) => {
        registeredCommands.push(name);
      },
      on: (event: string, handler: ExtensionEventHandler) => {
        handlers[event] = handler;
      },
      sendUserMessage: () => {},
    } as unknown as ExtensionAPI;

    piSkillLibraryExtension(mockPi);
    const sessionStartHandler = handlers["session_start"];
    assert(sessionStartHandler !== undefined);

    const mockCtx = {
      cwd: projectDir,
      hasUI: true,
      isIdle: () => true,
    } as unknown as ExtensionContext;
    await sessionStartHandler({ type: "session_start", reason: "startup" }, mockCtx);

    expect(registeredCommands).toEqual(["pi-skill-library", "library:release-notes"]);
    expect(sentMessageTypes).toEqual(["pi-skill-library.message"]);
  });
});
