// Words that describe the request rather than the app ("build me a simple
// guestbook dApp on QIE mainnet and publish it" is a guestbook).
const FILLER = new Set(
  (
    "a an the me my our your i we please can you could would write build create make " +
    "code develop generate add simple basic small minimal tiny quick new full little " +
    "with for that which and or of on in to into from using use it its this then also " +
    "deploy deployed publish published host hosted live online launch put go ship " +
    "qie mainnet testnet chain network blockchain onchain smart contract contracts " +
    "dapp app application website site page web frontend front end ui solidity evm devstation"
  ).split(" "),
);

/** A short default address: the two or three words that name the app. */
export function shortSlug(name: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w));
  let s = "";
  for (const w of words.slice(0, 3)) {
    const next = s ? `${s}-${w}` : w;
    if (next.length > 20) break;
    s = next;
  }
  if (!s) s = (words[0] ?? "").slice(0, 20);
  return s.length >= 3 ? s : `${s || "my"}-app`;
}
