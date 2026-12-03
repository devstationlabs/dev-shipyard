// Nonces of grant signatures already redeemed at /api/access, so a captured
// signature cannot be replayed.
//
// A nonce only has to be remembered while its signature could still be
// accepted: until issuedAt + AGENT_SIG_TTL_MS (issuedAtProblem refuses it
// after that). So each entry expires then and is pruned as it does.
//
// It used to refuse every sign-in once 50,000 nonces were held, which turned
// a flood of sign-ins into a lock-out for everyone. Now the set is bounded by
// time first; past `max` live entries (far more than the per-address rate
// limit lets anyone produce within a signature's five minutes) the entry
// closest to expiry is dropped, and that is logged.
//
// Per instance, like the rate limits: it stops a replay on the instance that
// saw the signature, and the five-minute expiry bounds the rest.

export class NonceSet {
  /** nonce → when its signature expires (ms). Insertion order. */
  private readonly seen = new Map<string, number>();
  private warnedAt = 0;

  constructor(
    private readonly ttlMs: number,
    private readonly max = 200_000,
  ) {}

  get size(): number {
    return this.seen.size;
  }

  private prune(now: number) {
    // Entries arrive roughly in expiry order (issuedAt is close to now), so
    // pruning from the front is enough; a full sweep runs only at the cap.
    for (const [n, until] of this.seen) {
      if (until > now) break;
      this.seen.delete(n);
    }
  }

  /**
   * Record `nonce` for a signature issued at `issuedAt`. False when it was
   * already redeemed and is still within its signature's lifetime.
   */
  redeem(nonce: string, issuedAt: number, now = Date.now()): boolean {
    this.prune(now);
    const until = this.seen.get(nonce);
    if (until !== undefined && until > now) return false;
    if (this.seen.size >= this.max) {
      for (const [n, u] of this.seen) if (u <= now) this.seen.delete(n);
      while (this.seen.size >= this.max) {
        const oldest = this.seen.keys().next().value;
        if (oldest === undefined) break;
        this.seen.delete(oldest);
      }
      if (now - this.warnedAt > 60_000) {
        this.warnedAt = now;
        console.warn(`[devstation] grant nonce set full (${this.max}); dropping the oldest`);
      }
    }
    this.seen.delete(nonce);
    // A second of margin over the check in issuedAtProblem.
    this.seen.set(nonce, issuedAt + this.ttlMs + 1_000);
    return true;
  }
}
