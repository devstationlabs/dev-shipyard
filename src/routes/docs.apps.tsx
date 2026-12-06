import { createFileRoute } from "@tanstack/react-router";
import { AppWindow } from "lucide-react";
import {
  DocPage,
  H2,
  H3,
  P,
  Bullets,
  Steps,
  Table,
  Callout,
  C,
  ConsoleLink,
  DocLink,
} from "@/components/docs/primitives";
import { APPS_DOMAIN, appUrl } from "@/lib/site-hosts";

export const Route = createFileRoute("/docs/apps")({
  head: () => ({ meta: [{ title: "Apps & Publishing · DevStation Docs" }] }),
  component: AppsDocs,
});

function AppsDocs() {
  return (
    <DocPage
      title="Apps & Publishing"
      icon={AppWindow}
      intro={`The apps kept in this browser: ones cloned from the Marketplace, ones made with build in the editor's terminal, and ones made with the console's earlier builder. Publish one and it is live on the web at its own ${APPS_DOMAIN} address. Apps built in Roots, the Coding Agent, live on Roots.`}
    >
      <H2>Your apps</H2>
      <P>
        Your apps are listed on your <ConsoleLink to="/activity">dashboard</ConsoleLink> and at{" "}
        <ConsoleLink to="/launchkit/apps">Apps</ConsoleLink>, where you can rename or delete one.
        Each app has its own page with:
      </P>
      <Bullets
        items={[
          "Its name, when it was last changed, and how many files it has.",
          "Where it is published, if it is.",
          "Where its source lives on GitHub, if you pushed it.",
          "The files themselves.",
        ]}
      />
      <Callout>
        These apps are saved in this browser only, and Roots cannot open them: it is a separate site
        with its own storage (see <DocLink to="/docs/coding-agent">Coding Agent</DocLink>). Publish
        an app, push it to GitHub, or download it to have a copy that lives somewhere else.
      </Callout>

      <H2>Publish an app</H2>
      <Steps
        steps={[
          { title: "Connect a wallet", body: "The site is owned by the wallet that publishes it." },
          {
            title: "Choose a name",
            body: (
              <P>
                The name becomes the address: <C>my-tip-jar</C> is published at{" "}
                <C>{appUrl("my-tip-jar")}</C>.
              </P>
            ),
          },
          {
            title: "Publish",
            body: "The files are uploaded and served over HTTPS within seconds. Publish again under the same name to update the site.",
          },
        ]}
      />

      <H3>Name rules</H3>
      <Bullets
        items={[
          "2 to 40 characters: lowercase letters, digits and hyphens. Anything else is turned into a hyphen.",
          "Not only digits.",
          "Not a reserved name. Names DevStation uses or may need, such as www, api, app, docs, explorer, dashboard, status and build, cannot be taken.",
          "Only the wallet that first published a name can publish to it again, so a shared link cannot be taken over.",
        ]}
      />

      <H3>Limits</H3>
      <Table
        head={["Limit", "Value"]}
        rows={[
          ["Files per site", "200"],
          ["Total size", "10 MB"],
          ["Publishes", "Rate limited per wallet and per connection"],
        ]}
      />

      <H2>Push to GitHub</H2>
      <P>
        From the app&apos;s page, push the files to a GitHub repository in two steps. Connect GitHub
        once, name a repository and click <C>1. Create repo</C>, then <C>2. Push to repo</C> commits
        the app&apos;s files to it. Later changes go up with <C>Push update</C>. GitHub asks for its{" "}
        <C>repo</C> permission, which covers all your repositories: GitHub has nothing narrower that
        can create a private one. DevStation only writes to the repository you name.
      </P>

      <H2>Sell an app</H2>
      <P>
        Apps can be listed on the Marketplace straight from the Sell page: choose one of your apps
        and it is packaged for you. Buyers get the files as a new app on their own Apps page. See{" "}
        <DocLink to="/docs/selling">Selling &amp; Earnings</DocLink>.
      </P>
    </DocPage>
  );
}
