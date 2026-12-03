# Supabase: the Coding Agent's database

Only the Coding Agent (`/agent`) uses Supabase. It keeps projects, credits,
model usage, connected accounts, published sites, feedback and admin settings
there. The rest of DevStation uses Netlify Blobs.

Supabase Auth is **not** used. People sign in with DevStation accounts (email,
password and a confirm code, the same as Hackathons), so the project needs no
email templates and no SMTP.

## Setting up a new project

1. Create a project at https://supabase.com.
2. Apply every file in `migrations/`, in filename order:
   - with the CLI: `supabase link --project-ref <ref>`, then `supabase db push`;
   - or paste each file into the SQL editor, oldest first.

   They create the tables, row-level security that keeps every table
   server-only, and the public `sites` storage bucket for published apps.
3. Give the server the project's URL and service key, as Netlify environment
   variables with the Functions scope:

   ```
   SUPABASE_URL=https://<ref>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service_role or sb_secret_… key>
   ```

   These are server-only. Never put them in a `VITE_` variable: that would
   ship them to every browser.

The project starts empty. Nothing is copied from the old Roots project.

The rest of the agent's setup is in `docs/integration/ROOTS.md`.
