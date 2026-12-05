// Hackathons run on another platform, listed on DevStation Hackathons with
// their full details. They are the organiser's events: registration and
// submission happen on the organiser's own site (linked everywhere), and
// every fact here is taken from it and credited to it.
//
// QIE Hackathon 3.0 (Mainnet Edition), from https://hackathon.qie.digital,
// read 2 December 2026. Closed: QIE has ended it, so it is listed as ended and
// carries no payout dates.
//
// QIE Hackathon 4 runs 15 January 2027 – 15 July 2027 and is entered here:
// builders add their DevStation project to it. The official prize pool is
// 25,000 QUSDC, paid by QIE, never by DevStation, and only to a QIE ID
// (.qie) whose owner completed KYC with QIE. Prizes are not paid in QIE,
// the native coin of QIE Blockchain. The payout field takes nothing else
// (lib/qie/kyc.ts).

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
  /** Where people register and sign in, when that is the organiser's site.
   *  Absent for an event entered here (`entry: "devstation"`). */
  registrationUrl?: string;
  /** Where teams take part: on the organiser's site, or here by adding a
   *  DevStation project to the event's builds. */
  entry: "organiser" | "devstation";
  /** The organiser has closed it: listed as ended whatever the dates say. */
  closed?: boolean;
  /** Prizes go only to a QIE ID whose owner completed KYC with QIE: adding a
   *  build asks for one, and it is checked with QIE (lib/qie/kyc.ts). */
  payoutTo?: "kyc-qie-id";
  /** The organiser's public winners list, if it has one. */
  winnersApi?: string;
  chains: string[];
  network: "mainnet" | "testnet";
  /** The organiser's time zone: dates are shown as the organiser states them,
   *  so "15 January" reads as 15 January wherever the reader is. */
  timeZone: string;
  /** ISO times. Only the opening is required: dates the organiser has not
   *  announced are left out, never guessed. */
  dates: {
    registrationOpens: string;
    submissionDeadline?: string;
    demoStart?: string;
    demoEnd?: string;
    winnersAnnounced?: string;
  };
  /** `total` is left out until the organiser announces it. */
  prizePool: { total?: string; currency: string; payoutModel: string };
  /** The "why" section: a heading and up to three points. */
  about: { title: string; points: Array<[string, string]> };
  /** Lines under each grand prize. */
  prizeNotes: string[];
  /** Under the timeline heading. */
  timelineIntro: string;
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
  entry: "organiser",
  closed: true,
  winnersApi: "https://hackathon.qie.digital/api/winners",
  chains: ["QIE Mainnet"],
  network: "mainnet",
  timeZone: "Europe/Paris",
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
    payoutModel: "Prizes are QIE's and paid by QIE Blockchain. DevStation pays nothing.",
  },
  about: {
    title: "Ship on Mainnet, launch to real users, prove traction.",
    points: [
      ["Deploy on Mainnet", "Ship a live product on QIE Mainnet, not just a prototype."],
      ["Prove real traction", "Win by showing usage, growth and measurable activity."],
      ["Judged by QIE", "QIE's judges review every submission for originality and effort."],
    ],
  },
  prizeNotes: ["Paid in USDT", "Paid by QIE Blockchain"],
  timelineIntro:
    "Build for four months, submit by the deadline, demo to the judges, then hear the results.",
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
      description: "Winners announced",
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
    { label: "Network", value: "Mainnet" },
  ],
};

export const QIE_HACKATHON_4: FeaturedHackathon = {
  id: "qie-hackathon-4",
  title: "QIE Hackathon 4",
  edition: "2027",
  tagline: "Build on QIE. Get paid to your QIE ID.",
  summary:
    "QIE's fourth hackathon runs from 15 January 2027 to 15 July 2027. Build on QIE, add your DevStation project here, and prizes are paid by QIE in QUSDC to a KYC-verified QIE ID. The official prize pool is 25,000 QUSDC. Every prize is subject to a hard gate of 100+ real active users. 50% is paid on announcement and 50% once the project shows further traction and a clear intent to scale.",
  organiser: { name: "QIE Blockchain", url: "https://www.qie.digital", email: "info@qie.digital" },
  officialUrl: "https://hackathon.qie.digital",
  art: {
    banner: "/hackathons/qie-hackathon-4.webp",
    tile: "/hackathons/qie-hackathon-4-tile.webp",
    logo: "/hackathons/qie-gem.svg",
  },
  entry: "devstation",
  payoutTo: "kyc-qie-id",
  chains: ["QIE Mainnet"],
  network: "mainnet",
  timeZone: "Africa/Johannesburg",
  dates: {
    registrationOpens: "2027-01-15T00:00:00+02:00",
    submissionDeadline: "2027-07-15T23:59:59+02:00",
    winnersAnnounced: "2027-08-05T23:59:59+02:00",
  },
  prizePool: {
    total: "25,000 QUSDC",
    currency: "QUSDC",
    payoutModel:
      "In QUSDC, paid by QIE Blockchain, only to a KYC-verified .qie ID given when the project was added. A raw wallet address is not accepted. Prizes are not paid in QIE, the native coin of QIE Blockchain. 50% is paid on or shortly after the winner announcement (on or before 5 August 2027) once that QIE ID is confirmed. The remaining 50% is paid once the project shows further traction and a clear intent to scale, assessed no earlier than 90 days after announcement; unpaid amounts are forfeited if that standard is not met by 31 December 2027, 23:59 SAST. Every prize is subject to a hard gate of at least 100 real active users and consistent daily mainnet use. DevStation never sends prizes and never pays out automatically.",
  },
  about: {
    title: "Build on QIE, enter here, get paid to your QIE ID.",
    points: [
      ["Build on QIE", "Write, deploy and verify your contracts on QIE with DevStation."],
      [
        "Enter on DevStation",
        "Add your published DevStation project to the hackathon's builds when it opens.",
      ],
      [
        "Paid to a verified QIE ID",
        "Prizes go only to a .qie ID whose owner completed KYC with QIE. 50% is paid on announcement and 50% after further traction and a clear intent to scale.",
      ],
    ],
  },
  prizeNotes: [
    "Paid in QUSDC by QIE",
    "To a KYC-verified QIE ID",
    "50% on announcement, 50% after further traction",
    "100+ real active users required",
  ],
  timelineIntro:
    "Registration and the build window open on 15 January 2027, 00:00 SAST. The submission deadline is 15 July 2027, 23:59 SAST. Winners are announced on or before 5 August 2027.",
  grandPrizes: [
    { place: "1st place", amount: "7,500 QUSDC" },
    { place: "2nd place", amount: "4,500 QUSDC" },
    { place: "3rd place", amount: "3,000 QUSDC" },
  ],
  specialAwards: [
    {
      place: "Most Traction",
      amount: "3,750 QUSDC",
      note: "Minimum 10,000 real active users, verified on-chain and by anti-sybil review. Not awarded if no entry meets that floor.",
    },
    {
      place: "Community Choice",
      amount: "1,250 QUSDC",
      note: "Must meet the 100+ real active user eligibility floor; selected from eligible entries by the published community vote.",
    },
    {
      place: "Best Student Team",
      amount: "1,250 QUSDC",
      note: "Must meet the 100+ real active user eligibility floor. The solo entrant, or at least two-thirds of the team, must be enrolled in a recognised secondary or tertiary programme during the season, with proof on request.",
    },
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
      prize: "750 QUSDC",
    },
    {
      emoji: "🤖",
      name: "AI + Autonomous Agents",
      description:
        "Autonomous agents that transact, coordinate wallets and execute real commerce workflows.",
      examples: ["Autonomous wallets", "AI commerce", "Agent marketplaces", "On-chain agent ops"],
      prize: "750 QUSDC",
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
      prize: "750 QUSDC",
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
      prize: "750 QUSDC",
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
      prize: "750 QUSDC",
    },
  ],
  timeline: [
    {
      label: "Opens",
      date: "15 Jan 2027, 00:00 SAST",
      end: "2027-01-15T23:59:59+02:00",
      description:
        "Registration opens and the build window begins. Projects can be added to the builds from today.",
    },
    {
      label: "Build window",
      date: "15 Jan – 15 Jul 2027",
      end: "2027-07-15T23:59:59+02:00",
      description: "Six months to ship on QIE mainnet and grow real users.",
    },
    {
      label: "Submission",
      date: "15 Jul 2027, 23:59 SAST",
      end: "2027-07-15T23:59:59+02:00",
      description: "Submission deadline. Late submissions are not accepted.",
    },
    {
      label: "Judging",
      date: "From 16 Jul 2027",
      end: "2027-08-05T23:59:59+02:00",
      description: "Judging and verification review, typically within 21 days of the deadline.",
    },
    {
      label: "Winners",
      date: "On or before 5 Aug 2027",
      end: "2027-08-05T23:59:59+02:00",
      description:
        "Winners announced. 50% of each prize is paid on or shortly after announcement, once the winner's KYC-verified .qie ID is confirmed.",
    },
    {
      label: "Second payout",
      date: "By 31 Dec 2027",
      end: "2027-12-31T23:59:59+02:00",
      description:
        "The remaining 50% is paid once the project shows further traction and a clear intent to scale, assessed no earlier than 90 days after announcement. Unpaid amounts are forfeited if that standard is not met by 31 December 2027, 23:59 SAST.",
    },
  ],
  judging: [
    {
      name: "Traction and real users",
      weight: 40,
      description:
        "Real Active Users, retention, consistent organic on-chain use, and credible growth toward the North Star.",
    },
    {
      name: "Product quality and originality",
      weight: 25,
      description:
        "A working product people can actually use; craft; originality; the team understands and can maintain its own code.",
    },
    {
      name: "Use of QIE features",
      weight: 20,
      description:
        "Meaningful use of QIE ID, QIE Wallet (including MCP and AI-agent support), QIEDEX, QUSDC, Oracles, or other official QIE components.",
    },
    {
      name: "Plan for growth",
      weight: 15,
      description:
        "A realistic path to more real users, easier ways to buy or swap QIE, and broader interoperability.",
    },
  ],
  bonus:
    "Projects that use official QIE products — including QIE ID, QIE Wallet (including Wallet MCP and AI-agent support), QIEDEX, QUSDC, and QIE Oracles — receive bonus consideration in judging. Integration is encouraged, not a substitute for real users and real on-chain use.",
  requirements: [
    "A published DevStation project",
    "A QIE ID (.qie) with KYC completed with QIE, for the prize",
    "At least 100 real active users and consistent daily on-chain transactions on QIE mainnet (chain ID 1990) during the Measurement Window of 16 June 2027, 00:00 SAST through 15 July 2027, 23:59 SAST",
  ],
  antiAbuse: [
    {
      name: "Empty demos",
      description: "Projects with no meaningful live use.",
    },
    {
      name: "Last-minute templates",
      description:
        "Weekend-only or last-minute AI templates that were not operated as a real product.",
    },
    {
      name: "Fake activity",
      description:
        "Sybil farms, wash trading, self-trades, self-funded circular transactions, scripted bursts, dust spam, or other fake activity intended to inflate counts.",
    },
  ],
  quickstart: QIE_HACKATHON_3.quickstart.filter((q) => !q.title.startsWith("Submit")),
  ecosystem: QIE_HACKATHON_3.ecosystem,
  faq: [
    {
      question: "When does QIE Hackathon 4 run?",
      answer:
        "From 15 January 2027, 00:00 SAST to 15 July 2027, 23:59 SAST. That is also the submission deadline. Winners are announced on or before 5 August 2027. All times are in SAST (Africa/Johannesburg, UTC+2).",
    },
    {
      question: "How do we enter?",
      answer:
        "Sign in to DevStation Hackathons, publish your project, and add it to QIE Hackathon 4's builds once it opens. You give the QIE ID prizes are paid to when you add it.",
    },
    {
      question: "How are prizes paid?",
      answer:
        "In QUSDC, by QIE Blockchain, only to a QIE ID (.qie) whose owner has completed KYC with QIE. Prizes are not paid in QIE, the native coin of QIE Blockchain. A wallet address is not accepted. 50% of each prize is paid on or shortly after the winner announcement (on or before 5 August 2027), once that QIE ID is confirmed. The remaining 50% is paid once the project shows further traction and a clear intent to scale, assessed no earlier than 90 days after announcement; unpaid amounts are forfeited if that standard is not met by 31 December 2027, 23:59 SAST. DevStation checks the QIE ID with QIE when you add your project and again before a build is marked a winner. DevStation itself never sends prizes.",
    },
    {
      question: "What is the 100+ real active user gate?",
      answer:
        "Every prize, including overall places, track awards, Community Choice and Best Student Team, requires at least 100 real active users and consistent daily on-chain transactions on QIE mainnet in the Measurement Window of 16 June 2027, 00:00 SAST through 15 July 2027, 23:59 SAST. The Most Traction award also needs a minimum of 10,000 real active users; if no entry meets that floor, that prize is not awarded.",
    },
    {
      question: "How do I get a QIE ID and complete KYC?",
      answer:
        "Claim a .qie name and complete KYC at id.qie.digital, then point the name at your wallet. The payout field accepts it once QIE reports it as verified.",
    },
    {
      question: "Who runs this hackathon?",
      answer:
        "QIE Blockchain. Judging and prizes are QIE's; entries are made on DevStation Hackathons. Questions go to info@qie.digital.",
    },
  ],
  links: QIE_HACKATHON_3.links,
  stats: [
    { label: "Prize pool", value: "25,000 QUSDC" },
    { label: "Starts", value: "15 Jan 2027" },
    { label: "Deadline", value: "15 Jul 2027" },
    { label: "Paid to", value: "QIE ID" },
  ],
};

/** Newest first. */
export const FEATURED_HACKATHONS: FeaturedHackathon[] = [QIE_HACKATHON_4, QIE_HACKATHON_3];

export function featuredById(id: string): FeaturedHackathon | null {
  return FEATURED_HACKATHONS.find((h) => h.id === id) ?? null;
}

export type FeaturedPhase = "upcoming" | "open" | "judging" | "ended";

/** Where a featured hackathon is now: open until the submission deadline,
 *  judging until winners are announced, then ended. */
export function featuredPhase(h: FeaturedHackathon, now = Date.now()): FeaturedPhase {
  if (h.closed) return "ended";
  if (now < Date.parse(h.dates.registrationOpens)) return "upcoming";
  // No deadline announced yet: open from the start until there is one.
  if (!h.dates.submissionDeadline || now <= Date.parse(h.dates.submissionDeadline)) return "open";
  if (!h.dates.winnersAnnounced || now <= Date.parse(h.dates.winnersAnnounced)) return "judging";
  return "ended";
}

/** Epoch ms of the submission deadline; Infinity until one is announced. */
export function featuredDeadline(h: FeaturedHackathon): number {
  return h.dates.submissionDeadline ? Date.parse(h.dates.submissionDeadline) : Infinity;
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
