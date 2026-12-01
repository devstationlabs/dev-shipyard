// Plugins DevStation ships and has reviewed. They are ordinary plugins (a
// manifest and a sandboxed panel using the public SDK); being official only
// means their contracts are named on the review screen and they come
// installed.

import type { PluginManifest } from "../manifest";
import { faucetPlugin } from "./faucet";
import { qiedexPlugin } from "./qiedex";
import { qieidPlugin } from "./qieid";
import { qielendPlugin } from "./qielend";

export const OFFICIAL_PLUGINS: readonly PluginManifest[] = [
  qiedexPlugin,
  qielendPlugin,
  qieidPlugin,
  faucetPlugin,
];
