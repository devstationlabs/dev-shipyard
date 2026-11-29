import type { GettingStartedStep } from "@/lib/data/marketplace/official";
import { isSkillName } from "./bundle";

export { isSkillName };

// How a skill from the marketplace is installed and used. The same for every
// skill, official or bought: where its folder goes, and how the DevStation
// CLI, the web Coding Agent and Claude Code each pick it up.

/** One shell word. A safe name is left bare, so the commands read as people
 *  would type them; anything else is single-quoted, with a quote inside it
 *  closed, escaped and reopened, so it is never more than one argument. */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function skillInstallSteps(skillName: string): GettingStartedStep[] {
  // Quoted whatever the caller checked: this is the last step before the text
  // is pasted into somebody's terminal.
  const dir = shellQuote(`.devstation/skills/${skillName}`);
  return [
    {
      title: "Save the skill",
      body: `Download the ${skillName} folder and put it in your project's .devstation/skills folder, or in ~/.devstation/skills to use it in every project. Skills in .claude/skills are read too, so the same folder works for Claude Code.`,
      code: `mkdir -p ${dir}\n# put SKILL.md, and the files beside it, in that folder\nls ${dir}`,
    },
    {
      title: "Use it in the DevStation CLI",
      body: "Start a session in the project. /skill lists the skills it found. Run this one by name, followed by what you want done.",
      code: `devstation\n/skill\n/${skillName} <what you want done>`,
    },
    {
      title: "Use it in the web Coding Agent",
      body: "Upload the skill folder into your workspace with the folder button, then ask the agent to follow it.",
      code: `Follow .devstation/skills/${skillName}/SKILL.md to <what you want done>`,
    },
  ];
}

/** The skill folder a bundle's files live in: the directory holding SKILL.md.
 *
 *  Null for a name isSkillName refuses. The paths can come from a listing's
 *  on-chain metadata, which no upload check has seen, and the answer is
 *  written into copy-paste shell commands. */
export function skillNameFromPaths(paths: readonly string[]): string | null {
  const skill = paths.find((path) => /(^|\/)SKILL\.md$/.test(path));
  if (!skill) return null;
  const parts = skill.split("/");
  const name = parts.length > 1 ? parts[parts.length - 2] : null;
  return name !== null && isSkillName(name) ? name : null;
}
