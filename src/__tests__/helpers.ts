import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function writeSkill(root: string, name: string, body = "Follow the skill instructions."): Promise<string> {
  const directory = path.join(root, name);
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, "SKILL.md");
  await Bun.write(file, `---\nname: ${name}\ndescription: Instructions for ${name}.\n---\n\n${body}\n`);
  return file;
}
