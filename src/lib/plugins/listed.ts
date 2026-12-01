// Partner plugins DevStation has reviewed and lists on the Plugins page.
//
// A partner publishes a manifest at a URL of their own and submits it (the
// form on the Plugins page, POST /api/plugins). Once reviewed it is added here
// as data: the partner's code never enters this repository, and installing it
// still asks the person, shows its permissions, and runs it sandboxed.
// Listing does not make it official: only official plugins name contracts on
// the review screen.

export interface ListedPlugin {
  id: string;
  name: string;
  publisher: string;
  description: string;
  manifestUrl: string;
}

export const LISTED_PLUGINS: readonly ListedPlugin[] = [];
