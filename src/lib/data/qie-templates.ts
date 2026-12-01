import type { Template } from "./templates";

// QIE-only building blocks (Phase 7): each uses QIE's own contracts, which
// exist on QIE Mainnet only, and opens with every QIE address filled in.
//
//   QieNamePay            pay QIE or a token to a .qie name
//   QieNameLookup         .qie name <-> address, for other contracts to call
//   QusdcPayments         QUSDC order payments, straight to your wallet
//   QieToQusdcPayments    customers pay QIE, you receive QUSDC (via QIEDEX)
//
// Tested in an EVM against stand-ins for QIE's contracts, and the name
// contracts against the real QIE ID contracts on mainnet
// (qie-templates.test.ts).

const QIE_NAME_PAY_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// QIE ID record store (proxy). Docs: docs.qie.digital, QIE ID, On-chain resolution.
interface IQieRecordStore {
    function resolveCurrency(string calldata domain_, string calldata currency_) external view returns (address);
    function resolveMetadata(string calldata domain_, string calldata key_) external view returns (string memory);
}

/// @title QieNamePay
/// @notice Send QIE or any token to a .qie name instead of a 42-character
///         address. The name is resolved at the moment of payment through
///         QIE ID's own record stores, so a payment always goes where the
///         name points now.
/// @dev QIE ID exists on QIE Mainnet only. Pass the two record-store proxies:
///      the wallet store (free IDs) and the paid store (IDs bought on
///      id.qie.digital), tried in that order, as QIE documents.
contract QieNamePay {
    IQieRecordStore public immutable walletStore;
    IQieRecordStore public immutable paidStore;

    /// token is address(0) for QIE.
    event PaidName(
        string name,
        address indexed to,
        address indexed from,
        address indexed token,
        uint256 amount,
        string memo
    );

    constructor(address walletStore_, address paidStore_) {
        require(walletStore_ != address(0) && paidStore_ != address(0), "ZERO_ADDRESS");
        walletStore = IQieRecordStore(walletStore_);
        paidStore = IQieRecordStore(paidStore_);
    }

    /// @notice The address a .qie name (e.g. "alice.qie") points to, or
    ///         address(0) when no store resolves it (unknown or expired).
    function resolve(string calldata name) public view returns (address) {
        address a = _resolveIn(walletStore, name);
        if (a != address(0)) return a;
        return _resolveIn(paidStore, name);
    }

    /// @notice Pay QIE to a .qie name.
    function pay(string calldata name, string calldata memo) external payable {
        require(msg.value > 0, "NO_VALUE");
        address to = resolve(name);
        require(to != address(0), "NAME_NOT_FOUND");
        (bool ok, ) = to.call{value: msg.value}("");
        require(ok, "TRANSFER_FAILED");
        emit PaidName(name, to, msg.sender, address(0), msg.value, memo);
    }

    /// @notice Pay a token (QUSDC, for example) to a .qie name. Approve this
    ///         contract for amount first; the tokens go straight from the
    ///         payer to the name's owner and never sit here.
    function payToken(address token, string calldata name, uint256 amount, string calldata memo) external {
        require(amount > 0, "NO_AMOUNT");
        require(token.code.length > 0, "NOT_A_TOKEN");
        address to = resolve(name);
        require(to != address(0), "NAME_NOT_FOUND");
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, to, amount)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "TOKEN_TRANSFER_FAILED");
        emit PaidName(name, to, msg.sender, token, amount, memo);
    }

    function _resolveIn(IQieRecordStore store, string calldata name) private view returns (address) {
        // The QIE address record first, then the EVM record, as QIE documents.
        // A name that is unknown or expired reverts in the store: not found.
        try store.resolveCurrency(name, "qie") returns (address a) {
            if (a != address(0)) return a;
        } catch {}
        try store.resolveMetadata(name, "evm") returns (string memory s) {
            return _parseAddress(s);
        } catch {}
        return address(0);
    }

    /// "0x" + 40 hex characters to an address; anything else is address(0).
    function _parseAddress(string memory s) private pure returns (address) {
        bytes memory b = bytes(s);
        if (b.length != 42 || b[0] != "0" || (b[1] != "x" && b[1] != "X")) return address(0);
        uint160 r;
        for (uint256 i = 2; i < 42; i++) {
            uint8 c = uint8(b[i]);
            uint8 v;
            if (c >= 48 && c <= 57) v = c - 48;
            else if (c >= 97 && c <= 102) v = c - 87;
            else if (c >= 65 && c <= 70) v = c - 55;
            else return address(0);
            r = r * 16 + v;
        }
        return address(r);
    }
}
`;

const QIE_NAME_LOOKUP_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IQieRecordStore {
    function resolveCurrency(string calldata domain_, string calldata currency_) external view returns (address);
    function resolveMetadata(string calldata domain_, string calldata key_) external view returns (string memory);
}

interface IQieDefaultName {
    function resolve(address owner_) external view returns (string memory);
}

interface IQieWalletRegistry {
    function userDomain(address owner) external view returns (string memory);
}

/// @title QieNameLookup
/// @notice .qie names for your own contracts: a name to its address, and an
///         address to its name, the way QIE documents it. Call it from any
///         contract that wants to show or check who someone is.
/// @dev QIE ID exists on QIE Mainnet only. The reverse contracts (default
///      name, wallet registry) are not verified on the explorer, so a name
///      they return is only used once it resolves FORWARD to the same address
///      through a record store.
contract QieNameLookup {
    IQieDefaultName public immutable defaultName;
    IQieWalletRegistry public immutable walletRegistry;
    IQieRecordStore public immutable walletStore;
    IQieRecordStore public immutable paidStore;

    constructor(address defaultName_, address walletRegistry_, address walletStore_, address paidStore_) {
        require(
            defaultName_ != address(0) &&
                walletRegistry_ != address(0) &&
                walletStore_ != address(0) &&
                paidStore_ != address(0),
            "ZERO_ADDRESS"
        );
        defaultName = IQieDefaultName(defaultName_);
        walletRegistry = IQieWalletRegistry(walletRegistry_);
        walletStore = IQieRecordStore(walletStore_);
        paidStore = IQieRecordStore(paidStore_);
    }

    /// @notice Where "alice.qie" points, or address(0) (unknown or expired).
    function addressOf(string memory name) public view returns (address) {
        address a = _resolveIn(walletStore, name);
        if (a != address(0)) return a;
        return _resolveIn(paidStore, name);
    }

    /// @notice The name to show for an address: its chosen default, else its
    ///         free name; "" when it has none that points back to it.
    function nameOf(address owner) external view returns (string memory) {
        string memory n = _default(owner);
        if (_pointsTo(n, owner)) return n;
        n = _free(owner);
        if (_pointsTo(n, owner)) return n;
        return "";
    }

    /// @notice True when name currently points to owner.
    function isNameOf(address owner, string calldata name) external view returns (bool) {
        return _pointsTo(name, owner);
    }

    function _default(address owner) private view returns (string memory) {
        try defaultName.resolve(owner) returns (string memory n) {
            return n;
        } catch {
            return "";
        }
    }

    function _free(address owner) private view returns (string memory) {
        try walletRegistry.userDomain(owner) returns (string memory n) {
            return n;
        } catch {
            return "";
        }
    }

    function _pointsTo(string memory name, address owner) private view returns (bool) {
        return owner != address(0) && bytes(name).length > 0 && addressOf(name) == owner;
    }

    function _resolveIn(IQieRecordStore store, string memory name) private view returns (address) {
        try store.resolveCurrency(name, "qie") returns (address a) {
            if (a != address(0)) return a;
        } catch {}
        try store.resolveMetadata(name, "evm") returns (string memory s) {
            return _parseAddress(s);
        } catch {}
        return address(0);
    }

    function _parseAddress(string memory s) private pure returns (address) {
        bytes memory b = bytes(s);
        if (b.length != 42 || b[0] != "0" || (b[1] != "x" && b[1] != "X")) return address(0);
        uint160 r;
        for (uint256 i = 2; i < 42; i++) {
            uint8 c = uint8(b[i]);
            uint8 v;
            if (c >= 48 && c <= 57) v = c - 48;
            else if (c >= 97 && c <= 102) v = c - 87;
            else if (c >= 65 && c <= 70) v = c - 55;
            else return address(0);
            r = r * 16 + v;
        }
        return address(r);
    }
}
`;

const QUSDC_PAYMENTS_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20Balance {
    function balanceOf(address account) external view returns (uint256);
}

/// @title QusdcPayments
/// @notice Take QUSDC payments for orders. Each payment names an order id,
///         can be made once, goes straight to your wallet (nothing is held
///         here), and is recorded on chain so your app can check it.
/// @dev QUSDC has 6 decimals: 1 QUSDC is 1000000. The payer approves this
///      contract for the amount first (QUSDC has no permit). Tokens that take
///      a fee on transfer are refused, so the amount recorded is the amount
///      received. For refunds, a checkout page and server-side confirmation,
///      see the QUSDC Checkout kit in the DevStation marketplace.
contract QusdcPayments {
    address public immutable token;
    address public payee;
    address public owner;

    struct Payment {
        address payer;
        uint256 amount;
        uint64 paidAt;
    }

    /// keccak256(orderId) => payment.
    mapping(bytes32 => Payment) private _payments;

    event Paid(string orderId, bytes32 indexed key, address indexed payer, uint256 amount);
    event PayeeChanged(address indexed payee);
    event OwnerChanged(address indexed owner);

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    constructor(address token_, address payee_, address owner_) {
        require(token_ != address(0) && payee_ != address(0) && owner_ != address(0), "ZERO_ADDRESS");
        require(token_.code.length > 0, "NOT_A_TOKEN");
        token = token_;
        payee = payee_;
        owner = owner_;
        emit PayeeChanged(payee_);
        emit OwnerChanged(owner_);
    }

    /// @notice Pay amount (in token units) for orderId.
    function pay(string calldata orderId, uint256 amount) external {
        require(bytes(orderId).length > 0 && bytes(orderId).length <= 128, "BAD_ORDER_ID");
        require(amount > 0, "NO_AMOUNT");
        bytes32 key = keccak256(bytes(orderId));
        require(_payments[key].payer == address(0), "ALREADY_PAID");
        _payments[key] = Payment(msg.sender, amount, uint64(block.timestamp));

        address to = payee;
        uint256 before = IERC20Balance(token).balanceOf(to);
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, to, amount)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "TOKEN_TRANSFER_FAILED");
        require(IERC20Balance(token).balanceOf(to) - before == amount, "FEE_ON_TRANSFER");
        emit Paid(orderId, key, msg.sender, amount);
    }

    function isPaid(string calldata orderId) external view returns (bool) {
        return _payments[keccak256(bytes(orderId))].payer != address(0);
    }

    function paymentOf(string calldata orderId)
        external
        view
        returns (address payer, uint256 amount, uint64 paidAt)
    {
        Payment memory p = _payments[keccak256(bytes(orderId))];
        return (p.payer, p.amount, p.paidAt);
    }

    function setPayee(address payee_) external onlyOwner {
        require(payee_ != address(0), "ZERO_ADDRESS");
        payee = payee_;
        emit PayeeChanged(payee_);
    }

    function transferOwnership(address owner_) external onlyOwner {
        require(owner_ != address(0), "ZERO_ADDRESS");
        owner = owner_;
        emit OwnerChanged(owner_);
    }
}
`;

const QIE_TO_QUSDC_PAYMENTS_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// QIEDEX router (Uniswap V2 interface). QIEDEX names wrapped QIE "WETH" in
/// its router, like every V2 fork.
interface IQiedexRouter {
    function WETH() external view returns (address);
    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory);
    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable
        returns (uint256[] memory amounts);
}

/// @title QieToQusdcPayments
/// @notice Customers pay in QIE; you receive QUSDC. Each payment is swapped on
///         QIEDEX in the same transaction and the QUSDC goes straight to your
///         wallet, so your revenue is not exposed to QIE's price.
/// @dev QIEDEX and QUSDC exist on QIE Mainnet only. Every payment must name the
///      least QUSDC it accepts (minQusdcOut): read quote() first and take a
///      little off for slippage. A payment that would get less reverts and
///      costs the payer nothing but gas.
contract QieToQusdcPayments {
    IQiedexRouter public immutable router;
    address public immutable wqie;
    address public immutable qusdc;
    address public payee;
    address public owner;

    struct Payment {
        address payer;
        uint256 qieIn;
        uint256 qusdcOut;
        uint64 paidAt;
    }

    mapping(bytes32 => Payment) private _payments;

    event Paid(string orderId, bytes32 indexed key, address indexed payer, uint256 qieIn, uint256 qusdcOut);
    event PayeeChanged(address indexed payee);
    event OwnerChanged(address indexed owner);

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    constructor(address router_, address qusdc_, address payee_, address owner_) {
        require(
            router_ != address(0) && qusdc_ != address(0) && payee_ != address(0) && owner_ != address(0),
            "ZERO_ADDRESS"
        );
        router = IQiedexRouter(router_);
        wqie = IQiedexRouter(router_).WETH();
        require(wqie != address(0), "NO_WQIE");
        qusdc = qusdc_;
        payee = payee_;
        owner = owner_;
        emit PayeeChanged(payee_);
        emit OwnerChanged(owner_);
    }

    /// @notice How much QUSDC (6 decimals) qieIn wei of QIE swaps for now.
    function quote(uint256 qieIn) external view returns (uint256) {
        uint256[] memory amounts = router.getAmountsOut(qieIn, _path());
        return amounts[amounts.length - 1];
    }

    /// @notice Pay msg.value QIE for orderId; the payee receives at least
    ///         minQusdcOut QUSDC or the payment reverts.
    function pay(string calldata orderId, uint256 minQusdcOut) external payable {
        require(msg.value > 0, "NO_VALUE");
        require(minQusdcOut > 0, "SET_MIN_OUT");
        require(bytes(orderId).length > 0 && bytes(orderId).length <= 128, "BAD_ORDER_ID");
        bytes32 key = keccak256(bytes(orderId));
        require(_payments[key].payer == address(0), "ALREADY_PAID");
        // Recorded before the swap: the router cannot pay the same order twice.
        _payments[key] = Payment(msg.sender, msg.value, 0, uint64(block.timestamp));
        uint256[] memory amounts = router.swapExactETHForTokens{value: msg.value}(
            minQusdcOut,
            _path(),
            payee,
            block.timestamp
        );
        uint256 out = amounts[amounts.length - 1];
        _payments[key].qusdcOut = out;
        emit Paid(orderId, key, msg.sender, msg.value, out);
    }

    function isPaid(string calldata orderId) external view returns (bool) {
        return _payments[keccak256(bytes(orderId))].payer != address(0);
    }

    function paymentOf(string calldata orderId)
        external
        view
        returns (address payer, uint256 qieIn, uint256 qusdcOut, uint64 paidAt)
    {
        Payment memory p = _payments[keccak256(bytes(orderId))];
        return (p.payer, p.qieIn, p.qusdcOut, p.paidAt);
    }

    function setPayee(address payee_) external onlyOwner {
        require(payee_ != address(0), "ZERO_ADDRESS");
        payee = payee_;
        emit PayeeChanged(payee_);
    }

    function transferOwnership(address owner_) external onlyOwner {
        require(owner_ != address(0), "ZERO_ADDRESS");
        owner = owner_;
        emit OwnerChanged(owner_);
    }

    function _path() private view returns (address[] memory path) {
        path = new address[](2);
        path[0] = wqie;
        path[1] = qusdc;
    }
}
`;

export const QIE_TEMPLATES: Template[] = [
  {
    id: "qie-name-pay",
    name: "QieNamePay",
    displayName: "Pay a .qie Name",
    category: "Utility",
    description:
      "Send QIE or any token (QUSDC, for example) to a .qie name instead of a long address. The name is looked up at the moment of payment.",
    longDescription:
      'pay(name, memo) sends QIE; payToken(token, name, amount, memo) sends a token the payer approved first. The name is resolved through QIE ID\'s own record stores, the free-ID store then the paid store, exactly as QIE documents, so a payment always goes where the name points at that moment. Unknown or expired names are refused rather than guessed. Nothing is held in the contract. Use it behind a "pay alice.qie" button, a tip jar or a payout script.',
    tags: ["QIE ID", "Payments", "QUSDC", "Names"],
    verified: true,
    deployCount: 0,
    author: "DevStation",
    version: "1.0.0",
    // Deploy gas measured in a local EVM (shanghai, code deposit included), +20%.
    estimatedGas: 1540000,
    mainnetOnly:
      "QIE ID (.qie names) exists on QIE Mainnet only, so this contract is deployed there.",
    solidity: QIE_NAME_PAY_SRC,
    abi: '[{"inputs":[{"internalType":"address","name":"walletStore_","type":"address"},{"internalType":"address","name":"paidStore_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"anonymous":false,"inputs":[{"indexed":false,"internalType":"string","name":"name","type":"string"},{"indexed":true,"internalType":"address","name":"to","type":"address"},{"indexed":true,"internalType":"address","name":"from","type":"address"},{"indexed":true,"internalType":"address","name":"token","type":"address"},{"indexed":false,"internalType":"uint256","name":"amount","type":"uint256"},{"indexed":false,"internalType":"string","name":"memo","type":"string"}],"name":"PaidName","type":"event"},{"inputs":[],"name":"paidStore","outputs":[{"internalType":"contract IQieRecordStore","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"string","name":"name","type":"string"},{"internalType":"string","name":"memo","type":"string"}],"name":"pay","outputs":[],"stateMutability":"payable","type":"function"},{"inputs":[{"internalType":"address","name":"token","type":"address"},{"internalType":"string","name":"name","type":"string"},{"internalType":"uint256","name":"amount","type":"uint256"},{"internalType":"string","name":"memo","type":"string"}],"name":"payToken","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"string","name":"name","type":"string"}],"name":"resolve","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"walletStore","outputs":[{"internalType":"contract IQieRecordStore","name":"","type":"address"}],"stateMutability":"view","type":"function"}]',
    args: [
      {
        name: "walletStore_",
        label: "QIE ID record store (free IDs)",
        type: "address",
        defaultFrom: "qieWalletStore",
        helper: "QIE's record store for free IDs made in QIE Wallet. Pre-filled on QIE Mainnet.",
      },
      {
        name: "paidStore_",
        label: "QIE ID record store (paid IDs)",
        type: "address",
        defaultFrom: "qiePaidStore",
        helper: "QIE's record store for IDs bought on id.qie.digital. Pre-filled on QIE Mainnet.",
      },
    ],
  },
  {
    id: "qie-name-lookup",
    name: "QieNameLookup",
    displayName: ".qie Name Lookup",
    category: "Utility",
    description:
      'Look up .qie names from your own contracts: addressOf("alice.qie") and nameOf(address), checked both ways.',
    longDescription:
      "A shared lookup other contracts can call. addressOf resolves a name through QIE ID's record stores; nameOf returns the name an address chose as its default, else its free name, and only when that name points back to the same address (QIE's reverse contracts are not verified yet, so their answer is checked before it is trusted). isNameOf(owner, name) answers a yes/no question for access checks. Read-only: it holds nothing and changes nothing.",
    tags: ["QIE ID", "Identity", "Names", "Lookup"],
    verified: true,
    deployCount: 0,
    author: "DevStation",
    version: "1.0.0",
    // Deploy gas measured in a local EVM (shanghai, code deposit included), +20%.
    estimatedGas: 1220000,
    mainnetOnly:
      "QIE ID (.qie names) exists on QIE Mainnet only, so this contract is deployed there.",
    solidity: QIE_NAME_LOOKUP_SRC,
    abi: '[{"inputs":[{"internalType":"address","name":"defaultName_","type":"address"},{"internalType":"address","name":"walletRegistry_","type":"address"},{"internalType":"address","name":"walletStore_","type":"address"},{"internalType":"address","name":"paidStore_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"internalType":"string","name":"name","type":"string"}],"name":"addressOf","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"defaultName","outputs":[{"internalType":"contract IQieDefaultName","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"owner","type":"address"},{"internalType":"string","name":"name","type":"string"}],"name":"isNameOf","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"owner","type":"address"}],"name":"nameOf","outputs":[{"internalType":"string","name":"","type":"string"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"paidStore","outputs":[{"internalType":"contract IQieRecordStore","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"walletRegistry","outputs":[{"internalType":"contract IQieWalletRegistry","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"walletStore","outputs":[{"internalType":"contract IQieRecordStore","name":"","type":"address"}],"stateMutability":"view","type":"function"}]',
    args: [
      {
        name: "defaultName_",
        label: "QIE ID default names",
        type: "address",
        defaultFrom: "qieDefaultName",
        helper: "resolve(address): the name an owner chose. Pre-filled on QIE Mainnet.",
      },
      {
        name: "walletRegistry_",
        label: "QIE ID wallet registry",
        type: "address",
        defaultFrom: "qieWalletRegistry",
        helper: "userDomain(address): the free name a wallet holds. Pre-filled on QIE Mainnet.",
      },
      {
        name: "walletStore_",
        label: "QIE ID record store (free IDs)",
        type: "address",
        defaultFrom: "qieWalletStore",
        helper: "Pre-filled on QIE Mainnet.",
      },
      {
        name: "paidStore_",
        label: "QIE ID record store (paid IDs)",
        type: "address",
        defaultFrom: "qiePaidStore",
        helper: "Pre-filled on QIE Mainnet.",
      },
    ],
  },
  {
    id: "qusdc-payments",
    name: "QusdcPayments",
    displayName: "QUSDC Payments",
    category: "DeFi",
    description:
      "Take QUSDC payments for orders. Each order can be paid once, goes straight to your wallet and is recorded on chain.",
    longDescription:
      "pay(orderId, amount) moves QUSDC from the payer to your wallet in one step (the payer approves this contract first; QUSDC has no permit). The order is recorded, so isPaid(orderId) and paymentOf(orderId) tell your app it was paid, and the same order cannot be paid twice. Fee-on-transfer tokens are refused so the recorded amount is the amount received. Nothing is held in the contract. QUSDC has 6 decimals: 1 QUSDC is 1000000. Need refunds, a checkout page and server-side confirmation? The QUSDC Checkout kit in the marketplace has them.",
    tags: ["QUSDC", "Payments", "Stablecoin", "Checkout"],
    verified: true,
    deployCount: 0,
    author: "DevStation",
    version: "1.0.0",
    // Deploy gas measured in a local EVM (shanghai, code deposit included), +20%.
    estimatedGas: 1480000,
    mainnetOnly: "QUSDC is on QIE Mainnet only, so this contract is deployed there.",
    solidity: QUSDC_PAYMENTS_SRC,
    abi: '[{"inputs":[{"internalType":"address","name":"token_","type":"address"},{"internalType":"address","name":"payee_","type":"address"},{"internalType":"address","name":"owner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"owner","type":"address"}],"name":"OwnerChanged","type":"event"},{"anonymous":false,"inputs":[{"indexed":false,"internalType":"string","name":"orderId","type":"string"},{"indexed":true,"internalType":"bytes32","name":"key","type":"bytes32"},{"indexed":true,"internalType":"address","name":"payer","type":"address"},{"indexed":false,"internalType":"uint256","name":"amount","type":"uint256"}],"name":"Paid","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"payee","type":"address"}],"name":"PayeeChanged","type":"event"},{"inputs":[{"internalType":"string","name":"orderId","type":"string"}],"name":"isPaid","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"owner","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"string","name":"orderId","type":"string"},{"internalType":"uint256","name":"amount","type":"uint256"}],"name":"pay","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"payee","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"string","name":"orderId","type":"string"}],"name":"paymentOf","outputs":[{"internalType":"address","name":"payer","type":"address"},{"internalType":"uint256","name":"amount","type":"uint256"},{"internalType":"uint64","name":"paidAt","type":"uint64"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"payee_","type":"address"}],"name":"setPayee","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"token","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"owner_","type":"address"}],"name":"transferOwnership","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      {
        name: "token_",
        label: "QUSDC",
        type: "address",
        defaultFrom: "qusdc",
        helper: "QIE's USDC-backed stablecoin. Pre-filled on QIE Mainnet.",
      },
      {
        name: "payee_",
        label: "Paid to",
        type: "address",
        defaultFrom: "wallet",
        helper: "Where payments go. Defaults to your connected wallet; the owner can change it.",
      },
      {
        name: "owner_",
        label: "Owner",
        type: "address",
        defaultFrom: "wallet",
        helper: "Can change where payments go.",
      },
    ],
  },
  {
    id: "qie-to-qusdc-payments",
    name: "QieToQusdcPayments",
    displayName: "Pay in QIE, Receive QUSDC",
    category: "DeFi",
    description:
      "Customers pay in QIE; each payment is swapped on QIEDEX in the same transaction and you receive QUSDC.",
    longDescription:
      "pay(orderId, minQusdcOut) takes QIE and swaps it to QUSDC on QIEDEX (WQIE to QUSDC) straight into your wallet, so your revenue is not exposed to QIE's price. Every payment must name the least QUSDC it accepts: read quote(qieIn) first and take a little off for slippage. QIEDEX's QIE/QUSDC pool is small, so large payments move the price; the minimum protects the payer. Orders are recorded (isPaid, paymentOf) and cannot be paid twice. Nothing is held in the contract.",
    tags: ["QIEDEX", "QUSDC", "Payments", "Swap"],
    verified: true,
    deployCount: 0,
    author: "DevStation",
    version: "1.0.0",
    // Deploy gas measured in a local EVM (shanghai, code deposit included), +20%.
    estimatedGas: 1730000,
    mainnetOnly: "QIEDEX and QUSDC are on QIE Mainnet only, so this contract is deployed there.",
    solidity: QIE_TO_QUSDC_PAYMENTS_SRC,
    abi: '[{"inputs":[{"internalType":"address","name":"router_","type":"address"},{"internalType":"address","name":"qusdc_","type":"address"},{"internalType":"address","name":"payee_","type":"address"},{"internalType":"address","name":"owner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"owner","type":"address"}],"name":"OwnerChanged","type":"event"},{"anonymous":false,"inputs":[{"indexed":false,"internalType":"string","name":"orderId","type":"string"},{"indexed":true,"internalType":"bytes32","name":"key","type":"bytes32"},{"indexed":true,"internalType":"address","name":"payer","type":"address"},{"indexed":false,"internalType":"uint256","name":"qieIn","type":"uint256"},{"indexed":false,"internalType":"uint256","name":"qusdcOut","type":"uint256"}],"name":"Paid","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"payee","type":"address"}],"name":"PayeeChanged","type":"event"},{"inputs":[{"internalType":"string","name":"orderId","type":"string"}],"name":"isPaid","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"owner","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"string","name":"orderId","type":"string"},{"internalType":"uint256","name":"minQusdcOut","type":"uint256"}],"name":"pay","outputs":[],"stateMutability":"payable","type":"function"},{"inputs":[],"name":"payee","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"string","name":"orderId","type":"string"}],"name":"paymentOf","outputs":[{"internalType":"address","name":"payer","type":"address"},{"internalType":"uint256","name":"qieIn","type":"uint256"},{"internalType":"uint256","name":"qusdcOut","type":"uint256"},{"internalType":"uint64","name":"paidAt","type":"uint64"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"qieIn","type":"uint256"}],"name":"quote","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"qusdc","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"router","outputs":[{"internalType":"contract IQiedexRouter","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"payee_","type":"address"}],"name":"setPayee","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"address","name":"owner_","type":"address"}],"name":"transferOwnership","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"wqie","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"}]',
    args: [
      {
        name: "router_",
        label: "QIEDEX router",
        type: "address",
        defaultFrom: "qiedexRouter",
        helper: "QIEDEX's swap router. Pre-filled on QIE Mainnet.",
      },
      {
        name: "qusdc_",
        label: "QUSDC",
        type: "address",
        defaultFrom: "qusdc",
        helper: "What you receive. Pre-filled on QIE Mainnet.",
      },
      {
        name: "payee_",
        label: "Paid to",
        type: "address",
        defaultFrom: "wallet",
        helper: "Receives the QUSDC. Defaults to your connected wallet; the owner can change it.",
      },
      {
        name: "owner_",
        label: "Owner",
        type: "address",
        defaultFrom: "wallet",
        helper: "Can change where payments go.",
      },
    ],
  },
];
