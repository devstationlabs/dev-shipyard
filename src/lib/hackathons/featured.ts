// Hackathons run on another platform, listed on DevStation Hackathons with
// their full details. They are the organiser's events: registration and
// submission happen on the organiser's own site (linked everywhere), and
// every fact here is taken from it and credited to it.
//
// QIE Hackathon 3.0 (Mainnet Edition), from https://hackathon.qie.digital,
// read 2 December 2026.

export interface FeaturedTrack {
  emoji: string;
  name: string;
  description: string;
  examples: string[];
  prize?: string;
}

export interface FeaturedPrize {
  place: string;
  amount: string;
  note?: string;
}

export interface FeaturedMilestone {
  label: string;
  date: string;
  /** ISO time the phase ends, for "now" and countdowns. */
  end: string;
  description: string;
}

export interface FeaturedHackathon {
  id: string;
  title: string;
  edition: string;
  tagline: string;
  summary: string;
  organiser: { name: string; url: string; email?: string };
  officialUrl: string;
  /** Where people register and sign in: the organiser's site. */
  registrationUrl: string;
  /** The organiser's public winners list, if it has one. */
  winnersApi?: string;
  chains: string[];
  network: "mainnet" | "testnet";
  dates: {
    registrationOpens: string;
    submissionDeadline: string;
    demoStart: string;
    demoEnd: string;
    winnersAnnounced: string;
  };
  prizePool: { total: string; currency: string; payoutModel: string };
  grandPrizes: FeaturedPrize[];
  specialAwards: FeaturedPrize[];
  tracks: FeaturedTrack[];
  timeline: FeaturedMilestone[];
  judging: Array<{ name: string; weight: number; description: string }>;
  bonus: string;
  requirements: string[];
  antiAbuse: Array<{ name: string; description: string }>;
  quickstart: Array<{ title: string; body: string }>;
  ecosystem: Array<{ name: string; description: string; url: string }>;
  faq: Array<{ question: string; answer: string }>;
  links: Array<{ label: string; url: string }>;
  stats: Array<{ label: string; value: string }>;
  /** How many people registered, as the organiser reports it. People
   *  register on the organiser's own site, so DevStation cannot count them:
   *  leave it unset until the organiser gives a number. */
  participants?: number;
  /** Artwork: a wide banner (16:9) and a square tile, under /public. */
  art?: { banner: string; tile: string; logo?: string };
}

export const QIE_HACKATHON_3: FeaturedHackathon = {
  id: "qie-hackathon-3",
  title: "QIE Hackathon 3.0",
  edition: "2026 · Mainnet Edition",
  tagline: "Build the company, not the demo.",
  summary:
    "Not the best demo: the best startup launched on QIE. Deploy on QIE Mainnet, launch to real users, and prove traction within 90 days.",
  organiser: { name: "QIE Blockchain", url: "https://www.qie.digital", email: "info@qie.digital" },
  officialUrl: "https://hackathon.qie.digital",
  art: {
    banner: "/hackathons/qie-hackathon-3.webp",
    tile: "/hackathons/qie-hackathon-3-tile.webp",
    logo: "/hackathons/qie-gem.svg",
  },
  registrationUrl: "https://hackathon.qie.digital/login",
  winnersApi: "https://hackathon.qie.digital/api/winners",
  chains: ["QIE Mainnet"],
  network: "mainnet",
  dates: {
    registrationOpens: "2026-08-01T00:00:00+02:00",
    submissionDeadline: "2026-11-30T23:59:59+01:00",
    demoStart: "2026-12-01T00:00:00+01:00",
    demoEnd: "2026-12-05T23:59:59+01:00",
    winnersAnnounced: "2026-12-10T23:59:59+01:00",
  },
  prizePool: {
    total: "$17,000",
    currency: "USDT",
    payoutModel:
      "50% paid on December 10, 2026; the other 50% after the team meets any 3 traction milestones within 90 days.",
  },
  grandPrizes: [
    { place: "1st place", amount: "$5,000 USDT" },
    { place: "2nd place", amount: "$3,000 USDT" },
    { place: "3rd place", amount: "$2,000 USDT" },
  ],
  specialAwards: [
    { place: "Most Traction", amount: "$2,500" },
    { place: "Community Choice", amount: "$1,000" },
    { place: "Best Student Team", amount: "$1,000" },
  ],
  tracks: [
    {
      emoji: "💰",
      name: "DeFi & Financial Infrastructure",
      description:
        "Lending, savings, payments, treasury, remittance and tokenized finance tools that move real value on-chain.",
      examples: [
        "Lending",
        "Savings",
        "Stablecoin payroll",
        "Remittance rails",
        "Tokenized assets",
        "Treasury",
      ],
      prize: "$500",
    },
    {
      emoji: "🤖",
      name: "AI + Autonomous Agents",
      description:
        "Autonomous agents that transact, coordinate wallets and execute real commerce workflows.",
      examples: ["Autonomous wallets", "AI commerce", "Agent marketplaces", "On-chain agent ops"],
      prize: "$500",
    },
    {
      emoji: "👥",
      name: "Consumer Apps & Social",
      description:
        "Consumer products with daily utility and engagement across communities, creators and identity.",
      examples: [
        "Creator economy",
        "Messaging",
        "Communities",
        "Loyalty",
        "Identity",
        "Monetization",
      ],
      prize: "$500",
    },
    {
      emoji: "🛒",
      name: "Commerce & Real World",
      description:
        "Blockchain in real business operations: merchants, subscriptions, invoicing, ticketing and supply chains.",
      examples: [
        "Merchant payments",
        "Invoicing",
        "Ticketing",
        "POS",
        "Supply chain",
        "Subscriptions",
      ],
      prize: "$500",
    },
    {
      emoji: "🏗️",
      name: "Developer Infrastructure & Tooling",
      description:
        "Tooling that improves the whole QIE ecosystem: wallets, SDKs, APIs, analytics and security.",
      examples: [
        "SDKs",
        "Wallet tooling",
        "APIs",
        "Analytics",
        "Explorers",
        "Indexers",
        "Security tools",
      ],
      prize: "$500",
    },
  ],
  timeline: [
    {
      label: "Registration",
      date: "Aug 1, 2026",
      end: "2026-08-01T23:59:59+02:00",
      description: "Registration opens",
    },
    {
      label: "Development period",
      date: "Aug 1 – Nov 30",
      end: "2026-11-30T23:59:59+01:00",
      description: "Build, deploy, launch and iterate",
    },
    {
      label: "Submission",
      date: "Nov 30, 23:59 CET",
      end: "2026-11-30T23:59:59+01:00",
      description: "Submission deadline",
    },
    {
      label: "Demo week",
      date: "Dec 1 – Dec 5",
      end: "2026-12-05T23:59:59+01:00",
      description: "Live demos and judging",
    },
    {
      label: "Winners",
      date: "Dec 10",
      end: "2026-12-10T23:59:59+01:00",
      description: "Winners announced and phase-1 payouts",
    },
  ],
  judging: [
    {
      name: "Innovation",
      weight: 30,
      description: "Creative solutions that bring something new to the blockchain space.",
    },
    {
      name: "Technical quality",
      weight: 25,
      description: "Sound contracts and architecture the team can explain to judges.",
    },
    {
      name: "User experience",
      weight: 15,
      description: "A polished product with intuitive design and functionality.",
    },
    {
      name: "Mainnet integration",
      weight: 15,
      description:
        "Contracts, transactions, deployment and frontend connectivity verified on QIE Mainnet.",
    },
    {
      name: "Business potential",
      weight: 15,
      description: "A clear path to real users and sustainable growth.",
    },
  ],
  bonus:
    "Projects that integrate several QIE components (QIE Wallet, QIE, QIE ID, QIEDEX, oracles) receive additional scoring consideration.",
  requirements: [
    "Deployment on QIE Mainnet (testnet-only projects are not eligible)",
    "Open-source smart contracts",
    "A live public app",
    "A public repository",
    "A demo video",
    "Documentation",
    "A team presentation",
  ],
  antiAbuse: [
    {
      name: "Forked or recycled code",
      description: "Code from previous hackathons or existing projects.",
    },
    {
      name: "Copied projects",
      description: "Projects copied from Ethereum or other blockchain hackathons.",
    },
    {
      name: "Simple clones",
      description: "Basic copies without meaningful innovation or differentiation.",
    },
    {
      name: "AI-generated projects",
      description: "Projects with minimal developer contribution or effort.",
    },
    {
      name: "No working demo",
      description: "Projects without a functional demonstration or deployment.",
    },
  ],
  quickstart: [
    {
      title: "Add QIE Testnet to your wallet",
      body: "Network name QIE Testnet, chain ID 1983, RPC https://rpc1testnet.qie.digital/. In DevStation, the built-in wallet is already on it.",
    },
    {
      title: "Get test QIE",
      body: "Use QIE's faucet at qie.digital/faucet, or Get test QIE in DevStation's wallet panel. A faucet never asks for a seed phrase, a private key or a deposit.",
    },
    {
      title: "Deploy a Solidity contract",
      body: "QIE is EVM-compatible: Hardhat, Foundry, Remix and DevStation's editor all work. Compile for EVM version shanghai.",
    },
    {
      title: "Verify it on the explorer",
      body: "Verify the source on testnet.qie.digital (and mainnet.qie.digital for your final deployment) so judges can read it.",
    },
    {
      title: "Submit on QIE's hackathon site",
      body: "Sign in at hackathon.qie.digital and submit your repository, live demo URL, contract address and track.",
    },
  ],
  ecosystem: [
    {
      name: "QIE ID",
      description: "Digital identity and access management for the QIE ecosystem.",
      url: "https://id.qie.digital/",
    },
    {
      name: "QIE Wallet",
      description: "A wallet for QIE coin and dApps.",
      url: "https://www.qiewallet.me/",
    },
    {
      name: "QIE Stable Coin",
      description: "A stable currency for payments in the QIE ecosystem.",
      url: "https://www.stable.qie.digital/",
    },
    {
      name: "QIEDEX",
      description: "Decentralized exchange for trading and liquidity on QIE.",
      url: "https://www.dex.qie.digital/",
    },
  ],
  faq: [
    {
      question: "Is registration open for Hackathon 3.0?",
      answer:
        "No. Registration and submissions closed at 23:59 CET on 30 November 2026. Registered teams can still sign in on QIE's hackathon site to view their projects.",
    },
    {
      question: "Do we need to deploy on QIE Mainnet?",
      answer:
        "Yes. Testnet-only projects are not eligible. Judges verify contracts, transactions, deployment and frontend connectivity on QIE Mainnet.",
    },
    {
      question: "What are the mandatory submission requirements?",
      answer:
        "Mainnet deployment, open-source smart contracts, a live public app, a public repository, a demo video, documentation and a team presentation.",
    },
    {
      question: "How are payouts structured?",
      answer:
        "Winners receive 50% on December 10, 2026. The remaining 50% is paid after meeting any 3 traction milestones within 90 days: wallet growth, transaction volume, recurring users, merchants, monthly active usage or revenue.",
    },
    {
      question: "What are the judging weights?",
      answer:
        "Innovation 30%, technical quality 25%, user experience 15%, mainnet integration 15% and business potential 15%.",
    },
    {
      question: "Can AI-assisted development be used?",
      answer:
        "Yes, it is encouraged. Teams must fully understand and maintain their code and be able to explain the architecture to judges.",
    },
    {
      question: "Who runs this hackathon?",
      answer:
        "QIE Blockchain runs it on hackathon.qie.digital. DevStation lists it with the details from QIE's site; registration, submission, judging and prizes are QIE's. Questions go to info@qie.digital.",
    },
  ],
  links: [
    { label: "Official site", url: "https://hackathon.qie.digital" },
    { label: "QIE docs", url: "https://docs.qie.digital" },
    { label: "Starter repos (github.com/qieadmin)", url: "https://github.com/qieadmin" },
    { label: "Chain source (github.com/qie-blockchain)", url: "https://github.com/qie-blockchain" },
    { label: "Testnet explorer", url: "https://testnet.qie.digital/" },
    { label: "Mainnet explorer", url: "https://mainnet.qie.digital/" },
    { label: "Telegram", url: "https://t.me/HovRonQiblockchain" },
    { label: "Discord", url: "https://discord.com/invite/8DD4kSHBvr" },
  ],
  stats: [
    { label: "Prize pool", value: "$17K" },
    { label: "Tracks", value: "5" },
    { label: "Build window", value: "4 months" },
    { label: "Payout model", value: "50/50" },
  ],
};

export const FEATURED_HACKATHONS: FeaturedHackathon[] = [QIE_HACKATHON_3];

export function featuredById(id: string): FeaturedHackathon | null {
  return FEATURED_HACKATHONS.find((h) => h.id === id) ?? null;
}

export type FeaturedPhase = "upcoming" | "open" | "judging" | "ended";

/** Where a featured hackathon is now: open until the submission deadline,
 *  judging until winners are announced, then ended. */
export function featuredPhase(h: FeaturedHackathon, now = Date.now()): FeaturedPhase {
  if (now < Date.parse(h.dates.registrationOpens)) return "upcoming";
  if (now <= Date.parse(h.dates.submissionDeadline)) return "open";
  if (now <= Date.parse(h.dates.winnersAnnounced)) return "judging";
  return "ended";
}

export interface FeaturedWinner {
  place: string;
  project: string;
  team?: string;
  url?: string;
}

/** The organiser's published winners, read from its public API. Empty until
 *  it publishes them, and on any failure. */
export async function featuredWinners(
  h: FeaturedHackathon,
  fetcher: typeof fetch = fetch,
): Promise<FeaturedWinner[]> {
  if (!h.winnersApi) return [];
  try {
    const res = await fetcher(h.winnersApi, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as { submissions?: Array<Record<string, unknown>> };
    const order: Record<string, string> = {
      first_place: "1st place",
      second_place: "2nd place",
      third_place: "3rd place",
    };
    const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : undefined);
    const httpUrl = (v: unknown) => {
      const s = str(v);
      return s && /^https?:\/\//i.test(s) ? s : undefined;
    };
    return (body.submissions ?? [])
      .filter((s) => typeof s.status === "string" && s.status in order)
      .sort(
        (a, b) =>
          Object.keys(order).indexOf(String(a.status)) -
          Object.keys(order).indexOf(String(b.status)),
      )
      .map((s) => ({
        place: order[String(s.status)],
        project: str(s.projectName) ?? str(s.title) ?? str(s.name) ?? "Project",
        team: str(s.teamName) ?? str(s.team),
        url: httpUrl(s.demoUrl) ?? httpUrl(s.liveUrl) ?? httpUrl(s.githubUrl),
      }));
  } catch {
    return [];
  }
}
