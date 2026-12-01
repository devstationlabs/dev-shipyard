// The starters on the start screen: a built-in template with every argument
// already filled in, so a first deploy is one click on Deploy. The deploy form
// still shows each value, editable, so nothing is created that the person did
// not see. The owner is the connected wallet (filled by the deploy page).

export interface Starter {
  id: string;
  templateId: string;
  title: string;
  blurb: string;
  args: Record<string, string>;
}

export const STARTERS: Starter[] = [
  {
    id: "token",
    templateId: "simple-erc20",
    title: "Your own token",
    blurb: "A QIE-20 token with a million units in your wallet. You can mint more later.",
    args: { name_: "My First Token", symbol_: "MFT", initialSupply_: "1000000" },
  },
  {
    id: "nft",
    templateId: "simple-erc721",
    title: "An NFT collection",
    blurb: "Up to 1,000 NFTs you can mint to anyone. Point it at your artwork later.",
    args: {
      name_: "My First Collection",
      symbol_: "MFC",
      baseURI_: "ipfs://your-metadata-folder/",
      maxSupply_: "1000",
    },
  },
  {
    id: "membership",
    templateId: "membership-pass",
    title: "A membership pass",
    blurb: "30-day passes you issue to members; any app can check if a pass is valid.",
    args: { name_: "Builder Pass", symbol_: "PASS", durationSeconds_: "2592000" },
  },
];

/** A starter's arguments for a template, or null when it is not a starter. */
export function starterArgs(starterId: string | undefined, templateId: string | undefined) {
  const s = STARTERS.find((x) => x.id === starterId && x.templateId === templateId);
  return s ? { ...s.args } : null;
}
