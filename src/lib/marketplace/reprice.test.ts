import { describe, expect, it } from "bun:test";
import { approvalsFor, planReprice, type RepriceListing } from "./reprice";

const ME = "0x598d38471923034972FABf42D8eaBc60AE32ebfd";
const OTHER = "0x1111111111111111111111111111111111111111";
const QIE = 10n ** 18n;
const TARGET = QIE / 10n;

let next = 0;
const l = (over: Partial<RepriceListing>): RepriceListing => ({
  id: next++,
  creator: ME,
  price: 5n * QIE,
  currency: "QIE",
  kind: "app",
  model: "one-time",
  active: true,
  hidden: false,
  sales: 0,
  deploys: 0,
  name: `Listing ${next}`,
  ...over,
});

describe("setting every paid listing to one QIE price", () => {
  it("updates paid QIE listings, relists QUSDC ones, leaves free ones free", () => {
    next = 0;
    const listings = [
      l({ price: 0n, name: "Free" }),
      l({ price: 10n * QIE, name: "TokenVesting" }),
      l({ currency: "QUSDC", price: 6_000_000n, name: "Dashboard Kit" }),
      l({ price: TARGET, name: "Already right" }),
      l({ active: false, name: "Unlisted" }),
      l({ hidden: true, name: "Hidden" }),
      l({ creator: OTHER, name: "Someone else's" }),
    ];
    const plan = planReprice(listings, ME.toLowerCase(), TARGET);
    expect(plan.steps).toEqual([
      { type: "update", id: 1, name: "TokenVesting", from: 10n * QIE },
      { type: "relist", id: 2, name: "Dashboard Kit", from: 6_000_000n, copyId: null },
    ]);
    expect(approvalsFor(plan.steps)).toBe(3);
  });

  it("picks up after an interrupted run: only the unlisting is left", () => {
    next = 0;
    const listings = [
      l({ currency: "QUSDC", price: 6_000_000n, name: "Holder Gate" }),
      l({ price: TARGET, name: "Holder Gate" }),
    ];
    const plan = planReprice(listings, ME, TARGET);
    expect(plan.steps).toEqual([
      { type: "relist", id: 0, name: "Holder Gate", from: 6_000_000n, copyId: 1 },
    ]);
    expect(approvalsFor(plan.steps)).toBe(1);
  });

  it("does not move a QUSDC listing someone bought", () => {
    next = 0;
    const plan = planReprice([l({ currency: "QUSDC", sales: 1, name: "Sold" })], ME, TARGET);
    expect(plan.steps).toEqual([]);
    expect(plan.skipped.map((s) => s.name)).toEqual(["Sold"]);
  });

  it("sets the featured price only for the contract owner", () => {
    next = 0;
    expect(planReprice([], ME, TARGET, { isOwner: true, perDay: 20n * QIE }).steps).toEqual([
      { type: "featured", from: 20n * QIE },
    ]);
    expect(planReprice([], ME, TARGET, { isOwner: false, perDay: 20n * QIE }).steps).toEqual([]);
    expect(planReprice([], ME, TARGET, { isOwner: true, perDay: TARGET }).steps).toEqual([]);
  });
});
