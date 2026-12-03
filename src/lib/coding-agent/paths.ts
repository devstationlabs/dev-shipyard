// Where the Coding Agent lives in the console: its own section, /agent, on
// console.devstation.online (roots.devstation.online redirects here).

export const AGENT_PATH = "/agent";

/** A page of the agent's section: agentPath("credits") is "/agent/credits". */
export function agentPath(page = ""): string {
  const p = page.replace(/^\/+/, "");
  return p ? `${AGENT_PATH}/${p}` : AGENT_PATH;
}
