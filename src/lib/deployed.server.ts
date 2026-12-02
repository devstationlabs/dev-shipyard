// Whether this server is a real deployment (Netlify, Vercel, any Lambda, or a
// production build), as opposed to a developer's machine or a test run.
//
// NODE_ENV alone is not enough: Netlify runs functions without setting it, so
// a check on NODE_ENV treated the live site as local. Behaviour meant only for
// local work (printing sign-in codes to the log instead of emailing them,
// cookies without Secure) must never happen on a deployment.

export function deployed(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(
    env.NODE_ENV === "production" ||
    env.NETLIFY ||
    env.VERCEL ||
    env.AWS_LAMBDA_FUNCTION_NAME ||
    env.LAMBDA_TASK_ROOT ||
    env.SITE_ID ||
    env.DEPLOY_ID ||
    env.CONTEXT === "production"
  );
}
