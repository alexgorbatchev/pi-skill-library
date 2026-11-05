import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { discoverLibrarySkills } from "../discoverLibrarySkills.js";
import { writeSkill } from "./helpers.js";

const settingsKey = "@alexgorbatchev/pi-skills-library";
let projectDir = "";
let ownedPaths: string[];

beforeEach(async () => {
  projectDir = await mkdtemp(path.join(tmpdir(), "pi-library-discovery-"));
  ownedPaths = [projectDir];
  await mkdir(path.join(projectDir, ".git"));
  await mkdir(path.join(projectDir, ".pi"));
});

afterEach(async () => {
  await rm(path.join(getAgentDir(), "settings.json"), { force: true });
  await Promise.all(ownedPaths.map((owned) => rm(owned, { recursive: true, force: true })));
});

async function discover() {
  return discoverLibrarySkills(projectDir, path.join(projectDir, "extension"));
}

describe("library discovery", () => {
  test("returns empty discovery without library roots", async () => {
    const result = await discover();
    expect(result).toEqual({
      skills: [],
      skillByName: new Map(),
      diagnostics: [],
      libraryPaths: [],
      librarySummaries: [],
    });
  });

  test("discovers project and ancestor roots until the Git boundary", async () => {
    const rootLibrary = path.join(projectDir, ".agents/skills-library");
    const nested = path.join(projectDir, "nested");
    const nestedLibrary = path.join(nested, ".pi/skills-library");
    const extension = path.join(nested, "extension");
    await writeSkill(rootLibrary, "root-skill");
    await writeSkill(nestedLibrary, "nested-skill");
    await writeSkill(path.join(extension, "skills-library"), "bundled-skill");
    const result = await discoverLibrarySkills(nested, extension);
    expect(result.skills.map((skill) => skill.name).sort()).toEqual(["bundled-skill", "nested-skill", "root-skill"]);
    expect(result.librarySummaries).toEqual([
      { libraryPath: nestedLibrary, scope: "project", skillNames: ["nested-skill"] },
      { libraryPath: rootLibrary, scope: "project", skillNames: ["root-skill"] },
      { libraryPath: path.join(extension, "skills-library"), scope: "project", skillNames: ["bundled-skill"] },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  test("resolves configured paths, deduplicates roots, and gives project skills precedence", async () => {
    const projectLibrary = path.join(projectDir, ".pi/custom");
    const homeLibrary = await mkdtemp(path.join(homedir(), "library-test-"));
    ownedPaths.push(homeLibrary);
    const projectFile = await writeSkill(projectLibrary, "shared-skill", "Project instructions.");
    await writeSkill(homeLibrary, "shared-skill", "Global instructions.");
    await writeSkill(homeLibrary, "global-skill");
    await Bun.write(
      path.join(projectDir, ".pi/settings.json"),
      JSON.stringify({
        [settingsKey]: { paths: [" custom ", projectLibrary, "", 42, "missing"] },
      }),
    );
    await Bun.write(
      path.join(getAgentDir(), "settings.json"),
      JSON.stringify({
        [settingsKey]: { paths: [`~/${path.basename(homeLibrary)}`] },
      }),
    );
    const result = await discover();
    expect(result.libraryPaths).toEqual([projectLibrary, homeLibrary]);
    expect(result.skillByName.get("shared-skill")?.filePath).toBe(projectFile);
    expect(result.skills.map((skill) => skill.name).sort()).toEqual(["global-skill", "shared-skill"]);
    expect(result.diagnostics).toHaveLength(1);
    expect(
      result.diagnostics[0]?.replaceAll(homeLibrary, "<global>").replaceAll(projectLibrary, "<project>"),
    ).toMatchInlineSnapshot(`"collision: name "shared-skill" collision (<global>/shared-skill/SKILL.md)"`);
  });

  test("derives sibling libraries from configured skills and package skills", async () => {
    const packageRoot = path.join(projectDir, "package");
    const configuredRoot = path.join(projectDir, ".pi/configured");
    await writeSkill(path.join(packageRoot, "skills"), "package-active");
    await writeSkill(path.join(packageRoot, "skills-library"), "package-library");
    await writeSkill(path.join(configuredRoot, "skills"), "configured-active");
    await writeSkill(path.join(configuredRoot, "skills-library"), "configured-library");
    await Bun.write(
      path.join(packageRoot, "package.json"),
      JSON.stringify({ name: "local-library-fixture", version: "1.0.0", pi: { skills: ["./skills"] } }),
    );
    await Bun.write(
      path.join(projectDir, ".pi/settings.json"),
      JSON.stringify({
        packages: [packageRoot],
        skills: ["./configured/skills"],
      }),
    );
    const result = await discover();
    expect(result.skills.map((skill) => skill.name).sort()).toEqual(["configured-library", "package-library"]);
    expect(result.libraryPaths).toEqual([
      path.join(configuredRoot, "skills-library"),
      path.join(packageRoot, "skills-library"),
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  test("discovers conventional global libraries and a user-scoped extension", async () => {
    const agentLibrary = path.join(getAgentDir(), "skills-library");
    const agents = path.join(homedir(), ".agents");
    const extension = await mkdtemp(path.join(homedir(), "library-extension-"));
    ownedPaths.push(agentLibrary, agents, extension);
    await writeSkill(agentLibrary, "agent-skill");
    await writeSkill(path.join(agents, "skills-library"), "user-skill");
    await writeSkill(path.join(extension, "skills-library"), "extension-skill");
    const result = await discoverLibrarySkills(projectDir, extension);
    expect(result.librarySummaries).toEqual([
      { libraryPath: agentLibrary, scope: "user", skillNames: ["agent-skill"] },
      { libraryPath: path.join(agents, "skills-library"), scope: "user", skillNames: ["user-skill"] },
      { libraryPath: path.join(extension, "skills-library"), scope: "user", skillNames: ["extension-skill"] },
    ]);
  });

  test("ignores invalid configuration and skills paths without a skills segment", async () => {
    await Bun.write(
      path.join(projectDir, ".pi/settings.json"),
      JSON.stringify({ [settingsKey]: { paths: "invalid" }, skills: ["./other"] }),
    );
    await writeSkill(path.join(projectDir, ".pi/other"), "active-skill");
    const result = await discover();
    expect(result.skills).toEqual([]);
    expect(result.libraryPaths).toEqual([]);
  });

  test("reports malformed library skills without silently accepting them", async () => {
    const root = path.join(projectDir, ".pi/skills-library/broken");
    await mkdir(root, { recursive: true });
    await Bun.write(path.join(root, "SKILL.md"), "---\nname: broken\n---\nMissing description.\n");
    const result = await discover();
    expect(result.skills).toEqual([]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.replaceAll(projectDir, "<project>")))
      .toMatchInlineSnapshot(`
      [
        "warning: description is required (<project>/.pi/skills-library/broken/SKILL.md)",
      ]
    `);
  });

  test("assigns skills to the most specific overlapping library root", async () => {
    const parent = path.join(projectDir, ".pi/skills-library");
    const nested = path.join(parent, "nested");
    await writeSkill(parent, "parent-skill");
    await writeSkill(nested, "nested-skill");
    await Bun.write(
      path.join(projectDir, ".pi/settings.json"),
      JSON.stringify({ [settingsKey]: { paths: [parent, nested] } }),
    );
    const result = await discover();
    expect(result.librarySummaries).toEqual([
      { libraryPath: parent, scope: "project", skillNames: ["parent-skill"] },
      { libraryPath: nested, scope: "project", skillNames: ["nested-skill"] },
    ]);
    const skill = result.skillByName.get("nested-skill");
    assert(skill);
    expect(skill.baseDir).toBe(path.join(nested, "nested-skill"));
  });
});
