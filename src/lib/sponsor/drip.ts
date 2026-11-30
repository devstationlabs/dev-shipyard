// The testnet drip's signed request: shared by the browser (which signs it)
// and the server (which verifies it). Pure, so both import it.

/**
 * The exact message a new wallet signs to ask for test QIE. Names the address
 * and a time, so a signature cannot be replayed for another wallet or reused
 * later (see issuedAtProblem in request-auth.ts for the window).
 */
export function dripMessage(params: { address: string; issuedAt: number }): string {
  return [
    "DevStation testnet funds request",
    "",
    `address: ${params.address.toLowerCase()}`,
    "network: QIE Testnet (1983)",
    `issuedAt: ${new Date(params.issuedAt).toISOString()}`,
    "",
    "Signing this asks DevStation for free test QIE. It costs nothing and",
    "authorises no transfer from your wallet.",
  ].join("\n");
}
