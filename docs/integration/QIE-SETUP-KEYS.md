# Keys for AI and the Coding Agent

Everything else on devstation.qie.digital runs without these. Code with AI
and the Coding Agent each need accounts that QIE owns. Add each value in
Netlify (Project configuration, Environment variables, Functions scope, never
with a `VITE_` prefix), then redeploy.

## Code with AI

One of the two providers is enough:

| Variable            | Where it comes from                                                     |
| ------------------- | ----------------------------------------------------------------------- |
| `FORTYTWO_API_KEY`  | A Fortytwo account (fortytwo.network): create an API key. Runs Qwen.    |
| `ANTHROPIC_API_KEY` | An Anthropic account (platform.claude.com): create an API key. Runs Claude. |

With only one key set, that provider is used. With both, Fortytwo is used
unless `AI_PROVIDER=anthropic`. Optional: `AI_ANTHROPIC_MODEL` (default
`claude-opus-5-5`) and `AI_ANTHROPIC_EFFORT` (default `low`, for quick
replies). The Coding Agent's "Auto" model follows the same choice.

Check: `/api/status` shows AI as configured, and Code with AI answers.

## Coding Agent (/agent)

| Variable                    | Where it comes from                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `SUPABASE_URL`              | The Supabase project already transferred to QIE: Project Settings, API, Project URL.                 |
| `SUPABASE_SERVICE_ROLE_KEY` | The same page: the `service_role` key (secret, server only).                                         |
| `SANDBOX_VERCEL_TOKEN`      | A Vercel account owned by QIE: Account Settings, Tokens, create a token for the team.               |
| `SANDBOX_VERCEL_TEAM_ID`    | That team's ID (`team_…`), under Team Settings.                                                     |
| `SANDBOX_VERCEL_PROJECT_ID` | The ID (`prj_…`) of any project in that team. An empty project is enough: nothing is deployed to it. |

The agent's templates and projects are stored in Supabase, so the templates
list stays empty until the two Supabase values are set. Vercel Sandbox is
where each project's agent runs; it is billed to that Vercel team.

Check: `/agent` lists the templates, and starting a project opens a
workspace.

### Foundry and Chromium ready in every workspace

Vercel's sandbox image has no Foundry and no browser. Without a base snapshot,
each new project installs them the first time it needs them, which takes
minutes. To have them ready from the start, run this once with the three
`SANDBOX_VERCEL_*` values above set in your shell:

```sh
bun run sandbox:base
```

It installs Foundry and Chromium in a sandbox, checks both work, saves it as a
snapshot that does not expire, and prints a line like
`SANDBOX_BASE_SNAPSHOT=snap_…`. Add that variable on Netlify and redeploy. New
projects then start from it. Run it again only when Foundry or Playwright is
updated.

Full details: [ROOTS.md](./ROOTS.md).
