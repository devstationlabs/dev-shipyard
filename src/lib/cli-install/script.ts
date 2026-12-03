import template from "./install.sh?raw";
import { SOURCE_REPO } from "@/lib/source-repo";

/** The installer as served: the template with the source repository in it. */
export function installScript(repo = SOURCE_REPO): string {
  return template.replace("__SOURCE_REPO__", repo);
}
