// What connecting GitHub hands DevStation, said where the button is.
//
// The OAuth app asks for GitHub's `repo` scope (api.github.ts): the only
// classic OAuth scope that can create a private repository and push to it.
// It is broad (every repository the account can reach, read and write), so
// the page says so in one line rather than leaving it to GitHub's consent
// screen.

export const GITHUB_SCOPE_NOTE =
  "Connecting grants GitHub's repo scope: read and write access to your public and private repositories. DevStation uses it only to push apps you choose, and you can revoke it in GitHub's settings.";
