/** Whether the agent's commands run in their own container on a separate
 *  runner (DEVSTATION_SANDBOX, on unless "off"). In a project's own Vercel
 *  Sandbox the machine is the isolation, and the site starts it with "off". */
export function sandboxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.DEVSTATION_SANDBOX ?? "").toLowerCase() !== "off";
}
