import type { Tutorial } from "./types";

// The first set of guided tutorials. Every step's solution is compiled in a
// test and must pass that step's own check (content.test.ts), so a lesson can
// never ask for something its answer does not do.

const HEADER = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
`;

// ── 1. Your first contract ─────────────────────────────────────────────

const HELLO_1 = `${HEADER}
/// A contract that stores one message on QIE.
contract HelloQie {
    // A state variable lives on the blockchain. "public" also creates a
    // free function called message() that anyone can use to read it.
    string public message;

    // Runs once, when the contract is deployed.
    constructor() {
        message = "Hello, QIE!";
    }
}
`;

const HELLO_2 = `${HEADER}
/// A contract that stores one message on QIE.
contract HelloQie {
    string public message;

    constructor() {
        message = "Hello, QIE!";
    }

    /// Replace the message. Anyone can call this.
    function setMessage(string calldata newMessage) external {
        message = newMessage;
    }
}
`;

const HELLO_3 = `${HEADER}
/// A contract that stores one message on QIE.
contract HelloQie {
    string public message;
    address public lastAuthor;

    /// Apps and explorers listen for this instead of re-reading the message.
    event MessageChanged(address indexed author, string message);

    constructor() {
        message = "Hello, QIE!";
        lastAuthor = msg.sender;
    }

    /// Replace the message. Anyone can call this.
    function setMessage(string calldata newMessage) external {
        require(bytes(newMessage).length > 0, "Empty message");
        message = newMessage;
        lastAuthor = msg.sender;
        emit MessageChanged(msg.sender, newMessage);
    }
}
`;

// ── 2. Your own token ──────────────────────────────────────────────────

const TOKEN_1 = `${HEADER}
/// A QIE-20 token (the same standard as ERC-20), written from scratch.
contract MyToken {
    string public name = "My Token";
    string public symbol = "MTK";
    uint8 public decimals = 18;
    uint256 public totalSupply;

    // Who holds how much. Every address starts at 0.
    mapping(address => uint256) public balanceOf;

    /// initialSupply is in whole tokens; it is scaled by 10^decimals.
    constructor(uint256 initialSupply) {
        totalSupply = initialSupply * 10 ** decimals;
        balanceOf[msg.sender] = totalSupply;
    }
}
`;

const TOKEN_2 = `${HEADER}
/// A QIE-20 token (the same standard as ERC-20), written from scratch.
contract MyToken {
    string public name = "My Token";
    string public symbol = "MTK";
    uint8 public decimals = 18;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 value);

    constructor(uint256 initialSupply) {
        totalSupply = initialSupply * 10 ** decimals;
        balanceOf[msg.sender] = totalSupply;
        emit Transfer(address(0), msg.sender, totalSupply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(to != address(0), "Zero address");
        require(balanceOf[msg.sender] >= value, "Not enough balance");
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        emit Transfer(msg.sender, to, value);
        return true;
    }
}
`;

const TOKEN_3 = `${HEADER}
/// A QIE-20 token (the same standard as ERC-20), written from scratch.
contract MyToken {
    string public name = "My Token";
    string public symbol = "MTK";
    uint8 public decimals = 18;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    // owner => spender => how much the spender may still move.
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(uint256 initialSupply) {
        totalSupply = initialSupply * 10 ** decimals;
        balanceOf[msg.sender] = totalSupply;
        emit Transfer(address(0), msg.sender, totalSupply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    /// Let spender move up to value of your tokens (a shop, a DEX, a vault).
    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        require(allowance[from][msg.sender] >= value, "Allowance too low");
        allowance[from][msg.sender] -= value;
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        require(to != address(0), "Zero address");
        require(balanceOf[from] >= value, "Not enough balance");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}
`;

// ── 3. An escrow ───────────────────────────────────────────────────────

const ESCROW_1 = `${HEADER}
/// Holds a buyer's payment until the deal is done.
contract Escrow {
    address public buyer;
    address public seller;
    // A neutral third party who can settle a dispute.
    address public arbiter;

    constructor(address seller_, address arbiter_) {
        require(seller_ != address(0) && arbiter_ != address(0), "Zero address");
        buyer = msg.sender;
        seller = seller_;
        arbiter = arbiter_;
    }
}
`;

const ESCROW_2 = `${HEADER}
/// Holds a buyer's payment until the deal is done.
contract Escrow {
    address public buyer;
    address public seller;
    address public arbiter;
    uint256 public amount;

    event Deposited(uint256 amount);

    constructor(address seller_, address arbiter_) {
        require(seller_ != address(0) && arbiter_ != address(0), "Zero address");
        buyer = msg.sender;
        seller = seller_;
        arbiter = arbiter_;
    }

    /// The buyer pays in, once.
    function deposit() external payable {
        require(msg.sender == buyer, "Only the buyer");
        require(amount == 0, "Already funded");
        require(msg.value > 0, "Send some QIE");
        amount = msg.value;
        emit Deposited(msg.value);
    }
}
`;

const ESCROW_3 = `${HEADER}
/// Holds a buyer's payment until the deal is done.
contract Escrow {
    address public buyer;
    address public seller;
    address public arbiter;
    uint256 public amount;
    bool public settled;

    event Deposited(uint256 amount);
    event Released(address to, uint256 amount);
    event Refunded(address to, uint256 amount);

    constructor(address seller_, address arbiter_) {
        require(seller_ != address(0) && arbiter_ != address(0), "Zero address");
        buyer = msg.sender;
        seller = seller_;
        arbiter = arbiter_;
    }

    function deposit() external payable {
        require(msg.sender == buyer, "Only the buyer");
        require(amount == 0, "Already funded");
        require(msg.value > 0, "Send some QIE");
        amount = msg.value;
        emit Deposited(msg.value);
    }

    /// Deal done: pay the seller. The buyer or the arbiter can do this.
    function release() external {
        require(msg.sender == buyer || msg.sender == arbiter, "Not allowed");
        emit Released(seller, _settle(seller));
    }

    /// Deal off: give the buyer their money back.
    function refund() external {
        require(msg.sender == seller || msg.sender == arbiter, "Not allowed");
        emit Refunded(buyer, _settle(buyer));
    }

    function _settle(address to) private returns (uint256 paid) {
        require(amount > 0 && !settled, "Nothing to settle");
        // Effects before the transfer: a receiver that calls back in finds
        // the escrow already settled and cannot be paid twice.
        settled = true;
        paid = amount;
        (bool ok, ) = to.call{value: paid}("");
        require(ok, "Transfer failed");
    }
}
`;

// ── 4. Accept payments for orders ──────────────────────────────────────

const ORDERS_1 = `${HEADER}
/// Customers pay for orders in QIE.
contract OrderPayments {
    address public owner;
    // orderId => how much was paid for it.
    mapping(string => uint256) public paidAmount;

    constructor() {
        owner = msg.sender;
    }

    function pay(string calldata orderId) external payable {
        require(msg.value > 0, "Send some QIE");
        paidAmount[orderId] = msg.value;
    }
}
`;

const ORDERS_2 = `${HEADER}
/// Customers pay for orders in QIE.
contract OrderPayments {
    address public owner;
    mapping(string => uint256) public paidAmount;

    event Paid(string orderId, address indexed payer, uint256 amount);

    constructor() {
        owner = msg.sender;
    }

    function pay(string calldata orderId) external payable {
        require(msg.value > 0, "Send some QIE");
        require(paidAmount[orderId] == 0, "Order already paid");
        paidAmount[orderId] = msg.value;
        emit Paid(orderId, msg.sender, msg.value);
    }
}
`;

const ORDERS_3 = `${HEADER}
/// Customers pay for orders in QIE.
contract OrderPayments {
    address public owner;
    mapping(string => uint256) public paidAmount;

    event Paid(string orderId, address indexed payer, uint256 amount);
    event Withdrawn(uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "Only the owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function pay(string calldata orderId) external payable {
        require(msg.value > 0, "Send some QIE");
        require(paidAmount[orderId] == 0, "Order already paid");
        paidAmount[orderId] = msg.value;
        emit Paid(orderId, msg.sender, msg.value);
    }

    /// Move everything paid so far to the owner.
    function withdraw() external onlyOwner {
        uint256 balance = address(this).balance;
        (bool ok, ) = owner.call{value: balance}("");
        require(ok, "Transfer failed");
        emit Withdrawn(balance);
    }
}
`;

const DEPLOY_BODY = [
  "Your contract compiles; now put it on QIE Testnet, where test QIE has no real value.",
  "Press **Deploy**. If the wallet panel shows `Get 1 test QIE`, press it first: a deploy costs a tiny amount of gas. Approve the deploy on the review screen.",
  "When it is confirmed, the panel shows your contract's functions as forms. Try one: that is your contract running on a real blockchain.",
];

export const TUTORIALS: Tutorial[] = [
  {
    id: "first-contract",
    title: "Your first contract",
    summary: "Store a message on QIE, change it, and announce the change with an event.",
    level: "Beginner",
    minutes: 10,
    outcome: "A contract live on QIE Testnet that anyone can read and update.",
    steps: [
      {
        id: "read",
        title: "Read and compile",
        body: [
          "This is a complete smart contract. `message` is stored on the blockchain, and the `constructor` sets it once, when the contract is deployed.",
          "Because `message` is `public`, Solidity also writes a free function, `message()`, that anyone can call to read it.",
          "Press **Explain with AI** under the editor to have each line explained, then press **Compile**.",
        ],
        task: "Compile the contract.",
        starter: HELLO_1,
        solution: HELLO_1,
        check: { kind: "compile", contract: "HelloQie", functions: ["message"] },
        quiz: {
          question: "What does public do on string public message?",
          options: [
            "Lets anyone change the message",
            "Creates a free function that reads the message",
            "Encrypts the message",
          ],
          answer: 1,
          explain:
            "public creates a getter, message(), so anyone can read the value. Changing it needs a function that writes it, which is the next step.",
        },
      },
      {
        id: "write",
        title: "Let people change it",
        body: [
          "A contract only does what its functions allow. Add a function that replaces the message:",
          "`function setMessage(string calldata newMessage) external { message = newMessage; }`",
          "`external` means it is called from outside the contract; `calldata` is a cheap, read-only place for the input.",
        ],
        task: "Add a setMessage function, then compile.",
        solution: HELLO_2,
        check: { kind: "compile", contract: "HelloQie", functions: ["message", "setMessage"] },
        hint: "Put the function inside the contract's braces, after the constructor.",
        quiz: {
          question: "Reading message() is free. What about calling setMessage?",
          options: [
            "Also free",
            "It is a transaction: it changes the blockchain and costs a little gas",
            "Only the deployer can call it",
          ],
          answer: 1,
          explain:
            "Anything that changes stored data is a transaction, paid for in gas. Reading is free because it changes nothing.",
        },
      },
      {
        id: "event",
        title: "Remember who changed it",
        body: [
          "Store who wrote the message last with `address public lastAuthor;` and set it to `msg.sender`, the wallet that called the function.",
          "Then announce every change with an event: declare `event MessageChanged(address indexed author, string message);` and `emit` it in `setMessage`. Apps and explorers listen for events instead of re-reading storage.",
          'While you are there, refuse an empty message with `require(bytes(newMessage).length > 0, "Empty message");`.',
        ],
        task: "Add lastAuthor and a MessageChanged event, then compile.",
        solution: HELLO_3,
        check: {
          kind: "compile",
          contract: "HelloQie",
          functions: ["setMessage", "lastAuthor"],
          events: ["MessageChanged"],
        },
        quiz: {
          question: "What is msg.sender?",
          options: [
            "The contract's own address",
            "The wallet or contract that called the function",
            "Whoever deployed the contract",
          ],
          answer: 1,
          explain:
            "msg.sender is whoever called this function, right now. The deployer is only msg.sender inside the constructor.",
        },
      },
      {
        id: "deploy",
        title: "Deploy and try it",
        body: DEPLOY_BODY,
        task: "Deploy HelloQie on QIE Testnet, then call setMessage.",
        solution: HELLO_3,
        check: { kind: "deploy", contract: "HelloQie" },
        quiz: {
          question: "You deployed on QIE Testnet. What did it cost?",
          options: [
            "Nothing real: test QIE has no value",
            "Real QIE from your wallet",
            "It is refunded after a day",
          ],
          answer: 0,
          explain:
            "Testnet works exactly like mainnet but its QIE is free. When you are ready, the same contract deploys on mainnet.",
        },
      },
    ],
  },
  {
    id: "own-token",
    title: "Your own token",
    summary: "Write a QIE-20 token from scratch: balances, transfers and allowances.",
    level: "Beginner",
    minutes: 15,
    outcome: "A working QIE-20 token on QIE Testnet, in your wallet.",
    steps: [
      {
        id: "balances",
        title: "Balances and supply",
        body: [
          "A token is a table of who holds how much: `mapping(address => uint256) public balanceOf`.",
          "The constructor creates the whole supply and gives it to the deployer. `decimals = 18` means 1 token is stored as 1 followed by 18 zeros, so amounts can be split finely.",
        ],
        task: "Compile the token.",
        starter: TOKEN_1,
        solution: TOKEN_1,
        check: {
          kind: "compile",
          contract: "MyToken",
          functions: ["name", "symbol", "decimals", "totalSupply", "balanceOf"],
        },
        quiz: {
          question: "With 18 decimals, how is 1 whole token stored?",
          options: ["As 1", "As 1 followed by 18 zeros", "As 18"],
          answer: 1,
          explain:
            "Blockchains have no fractions, so tokens count in tiny units. Wallets divide by 10^18 to show you 1.",
        },
      },
      {
        id: "transfer",
        title: "Send tokens",
        body: [
          "Add `transfer(address to, uint256 value)`: check the sender has enough, subtract from them, add to `to`.",
          "Wallets and explorers learn about transfers from the standard `Transfer(address indexed from, address indexed to, uint256 value)` event. Emit it in `transfer`, and in the constructor (from `address(0)`) for the initial supply.",
        ],
        task: "Add transfer and the Transfer event, then compile.",
        solution: TOKEN_2,
        check: {
          kind: "compile",
          contract: "MyToken",
          functions: ["transfer"],
          events: ["Transfer"],
        },
        quiz: {
          question: "Why require a high enough balance before subtracting?",
          options: [
            "Solidity 0.8 would revert anyway; the message tells the user why",
            "To save gas",
            "It is not needed",
          ],
          answer: 0,
          explain:
            "Since 0.8, an underflow reverts on its own, but with no reason. A require with a message is what the user sees.",
        },
      },
      {
        id: "allowance",
        title: "Let apps spend for you",
        body: [
          "Shops, DEXes and vaults need to move your tokens when you ask them to. That is `approve` and `transferFrom`.",
          "Add `allowance[owner][spender]`, `approve(spender, value)` with an `Approval` event, and `transferFrom(from, to, value)` that spends from the allowance. Move the shared transfer logic into a private `_move` function.",
        ],
        task: "Add approve, allowance and transferFrom, then compile.",
        solution: TOKEN_3,
        check: {
          kind: "compile",
          contract: "MyToken",
          functions: ["approve", "allowance", "transferFrom"],
          events: ["Approval"],
        },
        quiz: {
          question: "What does approve() let another address do?",
          options: [
            "Spend up to the approved amount of your tokens",
            "Create new tokens",
            "See your balance",
          ],
          answer: 0,
          explain:
            "That is why DevStation's review screen warns you about approvals: an unlimited one lets the spender move all of that token, now and later.",
        },
      },
      {
        id: "deploy",
        title: "Deploy your token",
        body: [
          ...DEPLOY_BODY.slice(0, 2),
          "The deploy panel asks for `initialSupply`: try 1000000. Then call `transfer` to send some to a friend's address.",
        ],
        task: "Deploy MyToken on QIE Testnet.",
        solution: TOKEN_3,
        check: { kind: "deploy", contract: "MyToken" },
        quiz: {
          question: "Your token is QIE-20. Which standard is that?",
          options: [
            "ERC-20: QIE-20 is its name on QIE",
            "A QIE-only format wallets cannot read",
            "ERC-721",
          ],
          answer: 0,
          explain:
            "QIE is EVM-compatible: a QIE-20 token is an ordinary ERC-20, so QIE Wallet, MetaMask and QIEDEX understand it.",
        },
      },
    ],
  },
  {
    id: "escrow",
    title: "An escrow",
    summary: "Hold a buyer's payment until the deal is done, with an arbiter for disputes.",
    level: "Intermediate",
    minutes: 15,
    outcome: "An escrow on QIE Testnet that releases or refunds QIE.",
    steps: [
      {
        id: "roles",
        title: "Who is involved",
        body: [
          "An escrow has three roles. The buyer deploys it, naming the seller and an arbiter who can settle a dispute.",
          "Notice the `require` in the constructor: refusing the zero address catches a missing argument before anything is stored.",
        ],
        task: "Compile the escrow.",
        starter: ESCROW_1,
        solution: ESCROW_1,
        check: { kind: "compile", contract: "Escrow", functions: ["buyer", "seller", "arbiter"] },
        quiz: {
          question: "Who is the buyer?",
          options: ["Whoever deploys the contract", "The arbiter", "Anyone who sends QIE"],
          answer: 0,
          explain: "buyer = msg.sender inside the constructor: the deployer.",
        },
      },
      {
        id: "deposit",
        title: "Pay in",
        body: [
          "Add `deposit()` marked `payable`, so it can receive QIE. Only the buyer may call it, only once, and with some QIE: `msg.value` is the amount sent.",
          "Store it in `uint256 public amount` and emit `Deposited(amount)`.",
        ],
        task: "Add a payable deposit function, then compile.",
        solution: ESCROW_2,
        check: {
          kind: "compile",
          contract: "Escrow",
          functions: ["deposit", "amount"],
          events: ["Deposited"],
        },
        quiz: {
          question: "What does payable allow?",
          options: [
            "The function to receive QIE with the call",
            "Anyone to withdraw",
            "The contract to pay gas for the caller",
          ],
          answer: 0,
          explain: "Without payable, a call that sends QIE is rejected.",
        },
      },
      {
        id: "settle",
        title: "Release or refund",
        body: [
          "Add `release()` (buyer or arbiter: pay the seller) and `refund()` (seller or arbiter: pay the buyer back), sharing a private `_settle(to)`.",
          "Order matters. Mark the escrow `settled` **before** sending QIE: a receiver that is a contract could call back in, and must find nothing left to take.",
        ],
        task: "Add release, refund and a settled flag, then compile.",
        solution: ESCROW_3,
        check: {
          kind: "compile",
          contract: "Escrow",
          functions: ["release", "refund", "settled"],
          events: ["Released", "Refunded"],
        },
        quiz: {
          question: "Why set settled = true before sending the QIE?",
          options: [
            "So a malicious receiver cannot call back in and be paid twice",
            "It saves gas",
            "The compiler requires it",
          ],
          answer: 0,
          explain:
            "This is checks-effects-interactions: change your own state first, call out last. It is the classic defence against re-entrancy.",
        },
      },
      {
        id: "deploy",
        title: "Deploy and settle",
        body: [
          ...DEPLOY_BODY.slice(0, 2),
          "The panel asks for `seller_` and `arbiter_`: your own address works for both while you try it. Then `deposit` a little QIE and `release` it.",
        ],
        task: "Deploy Escrow on QIE Testnet.",
        solution: ESCROW_3,
        check: { kind: "deploy", contract: "Escrow" },
        quiz: {
          question: "Who can refund the buyer?",
          options: ["The seller or the arbiter", "Only the buyer", "Anyone"],
          answer: 0,
          explain:
            "The buyer can release (they are happy); the seller can refund (they cannot deliver); the arbiter can do either.",
        },
      },
    ],
  },
  {
    id: "order-payments",
    title: "Accept payments for orders",
    summary: "Take QIE for orders, refuse double payments, and withdraw what you earned.",
    level: "Beginner",
    minutes: 10,
    outcome: "A payment contract on QIE Testnet your app can charge through.",
    steps: [
      {
        id: "pay",
        title: "Take a payment",
        body: [
          "An ordinary QIE transfer cannot say what it was for. A contract can: `pay(orderId)` records which order each payment belongs to.",
          "`mapping(string => uint256) public paidAmount` remembers how much each order paid.",
        ],
        task: "Compile the contract.",
        starter: ORDERS_1,
        solution: ORDERS_1,
        check: {
          kind: "compile",
          contract: "OrderPayments",
          functions: ["owner", "paidAmount", "pay"],
        },
        quiz: {
          question: "Where does the QIE sent with pay() go?",
          options: ["It stays in the contract", "Straight to the owner", "Back to the payer"],
          answer: 0,
          explain:
            "A payable function keeps what it receives unless it sends it on. Getting it out is step 3.",
        },
      },
      {
        id: "once",
        title: "Once per order",
        body: [
          'Refuse a second payment for the same order with `require(paidAmount[orderId] == 0, "Order already paid");`.',
          "Then emit `Paid(orderId, msg.sender, msg.value)` so your app or server sees each payment the moment it happens.",
        ],
        task: "Refuse double payments and emit a Paid event, then compile.",
        solution: ORDERS_2,
        check: { kind: "compile", contract: "OrderPayments", functions: ["pay"], events: ["Paid"] },
        quiz: {
          question: "Why emit an event?",
          options: [
            "So an app can see payments without checking every order",
            "Events move the money",
            "Payable functions need one",
          ],
          answer: 0,
          explain: "Events are cheap, indexed logs that apps and explorers subscribe to.",
        },
      },
      {
        id: "withdraw",
        title: "Get your money out",
        body: [
          "Add a `modifier onlyOwner` that checks `msg.sender == owner`, and a `withdraw()` that uses it to send the contract's balance, `address(this).balance`, to the owner.",
          "Emit `Withdrawn(amount)` so the withdrawal is on record.",
        ],
        task: "Add onlyOwner and withdraw, then compile.",
        solution: ORDERS_3,
        check: {
          kind: "compile",
          contract: "OrderPayments",
          functions: ["withdraw"],
          events: ["Withdrawn"],
        },
        quiz: {
          question: "What does the onlyOwner modifier do?",
          options: [
            "Stops anyone but the owner calling withdraw",
            "Makes the function free",
            "Sends the money to the owner",
          ],
          answer: 0,
          explain: "A modifier runs its checks first; _ is where the function body goes.",
        },
      },
      {
        id: "deploy",
        title: "Deploy and get paid",
        body: [
          ...DEPLOY_BODY.slice(0, 2),
          "Then call `pay` with an order id like `order-1` and a little QIE, and `withdraw` it back.",
        ],
        task: "Deploy OrderPayments on QIE Testnet.",
        solution: ORDERS_3,
        check: { kind: "deploy", contract: "OrderPayments" },
        quiz: {
          question: "To charge in a stablecoin instead of QIE, what would you use?",
          options: [
            "QUSDC, with approve and transferFrom",
            "Nothing: QIE is the only option",
            "Another blockchain",
          ],
          answer: 0,
          explain:
            "QUSDC is QIE's USDC-backed stablecoin. The QUSDC Payments template does exactly this on QIE Mainnet.",
        },
      },
    ],
  },
];

export function getTutorial(id: string): Tutorial | undefined {
  return TUTORIALS.find((t) => t.id === id);
}
