import { applyTerminology } from "@/lib/terminology";
import { QIE_TEMPLATES } from "./qie-templates";

export type TemplateCategory =
  | "Token Standards"
  | "DeFi"
  | "Governance"
  | "Utility"
  | "NFT"
  | "Custom";

/** A known onchain address the deploy form can pre-fill for an argument.
 *  Declared per-argument so seeding stays data-driven instead of a growing
 *  if-chain in the wizard, and so a template can never hardcode an address
 *  that is wrong on another network. */
export type ArgDefaultSource =
  | "wallet"
  | "qusdc"
  | "qieId"
  | "qieWalletStore"
  | "qiePaidStore"
  | "qieDefaultName"
  | "qieWalletRegistry"
  | "qiedexRouter";

export interface ConstructorArg {
  name: string;
  label: string;
  type: "string" | "uint" | "address" | "bool" | "address[]" | "uint[]";
  placeholder?: string;
  helper?: string;
  maxLength?: number;
  uppercase?: boolean;
  /** Pre-fill this argument from a known address for the ACTIVE chain. Left
   *  blank when that address isn't deployed there, so the user is prompted
   *  rather than handed a wrong-network address. */
  defaultFrom?: ArgDefaultSource;
  /** What a blank field means, for the few arguments where blank has an
   *  obvious meaning ("0 for unlimited"). Every other blank is an error. */
  emptyMeans?: string;
}

export interface Template {
  id: string;
  /** The Solidity contract identifier. This is NOT display copy: it is the
   *  solc source key (`${name}.sol`), the key the compiled artifact comes back
   *  under, the verification `contractName`, and the editor filename. Renaming
   *  it breaks compile + verify, including for already-deployed instances.
   *  Use `displayName` (via `templateLabel()`) for anything a user reads. */
  name: string;
  /** What a user sees, when it should differ from the contract identifier -
   *  e.g. "ERC-20 Token" for the contract `SimpleERC20`. Optional: falls back
   *  to `name`.
   *
   *  ALWAYS stored in neutral EVM wording. The QIE-native form ("QIE-20
   *  Token") is derived per-chain by `templateLabel()`; hardcoding "QIE-20"
   *  here would leak QIE naming onto a non-QIE chain. */
  displayName?: string;
  category: TemplateCategory;
  description: string;
  longDescription: string;
  tags: string[];
  /** True for templates that ship WITH DevStation, as opposed to
   *  community-submitted ones. It is a provenance flag, NOT an audit claim -
   *  no third-party audit has been performed, so the UI must label it
   *  "BUILT-IN", never "VERIFIED". */
  verified: boolean;
  deployCount: number;
  solidity: string;
  abi: string;
  args: ConstructorArg[];
  author: string;
  version: string;
  estimatedGas: number;
  /** Whether the deploy flow should offer an image upload (e.g. NFT collections). */
  requiresImage?: boolean;
  /** Wallet address of a community submitter. Built-in templates leave this unset;
   *  only the submitter may edit a user-submitted template. */
  submitter?: string;
  /** Epoch ms a community template was submitted. */
  createdAt?: number;
  /** Set when the template depends on contracts that exist on QIE Mainnet
   *  only (QIE ID, QUSDC, QIEDEX): why, in one sentence. The deploy form
   *  shows it and will not deploy on another network. */
  mainnetOnly?: string;
}

// Does the deploy flow show the image upload for this template? Community
// templates set the flag explicitly; built-ins default to NFT collections.
export function templateNeedsImage(t: Template): boolean {
  return t.requiresImage ?? t.category === "NFT";
}

const QIE_ID_GATE_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC721Balance {
    function balanceOf(address owner) external view returns (uint256);
}

/// @title QieIdGatedAllowlist
/// @notice Access control gated on holding a QIE ID (.qie) name, with an
///         onchain record of who claimed a place and when.
/// @dev The gate is deliberately \`balanceOf(user) > 0\` and nothing else.
///      QIE ID is an ERC-721Enumerable of .qie names (checked onchain).
///      balanceOf() and ownerOf() work, but token ids are large numbers that
///      cannot be worked out from a name, so ownerOf() only helps for an id
///      you already hold: a guessed id (1, 2, 3…) reverts as nonexistent.
///      tokenURI is empty, and ENS-style addr()/name() resolver calls revert,
///      so no contract can read which name a token is. "Holds at least one
///      name" is therefore the sound check; do not add name-resolution logic
///      on top of it.
///
///      The registry address is a constructor parameter rather than a
///      constant so this deploys on any network: pass the QIE ID address on
///      QIE Mainnet, or any ERC-721 you want to gate on elsewhere.
contract QieIdGatedAllowlist {
    IERC721Balance public immutable gateToken;
    address public owner;
    uint256 public claimed;
    uint256 public maxClaims;      // 0 = unlimited
    bool public claimingOpen;

    mapping(address => uint64) public claimedAt;   // 0 = has not claimed
    address[] private _members;

    event Claimed(address indexed member, uint256 position);
    event ClaimingToggled(bool open);
    event MaxClaimsChanged(uint256 maxClaims);
    event OwnerChanged(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error NotAContract();
    error ZeroAddress();
    error ClaimingClosed();
    error NoQieId();
    error AlreadyClaimed();
    error AllocationFull();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param gateToken_ ERC-721 whose holders may claim (QIE ID on QIE Mainnet).
    /// @param initialOwner Can open/close claiming and change the cap.
    /// @param maxClaims_ Maximum places; 0 for unlimited.
    constructor(address gateToken_, address initialOwner, uint256 maxClaims_) {
        if (gateToken_ == address(0) || initialOwner == address(0)) revert ZeroAddress();
        // gateToken is immutable, so a wrong address here bricks the contract
        // permanently, every read reverts and nobody can ever claim. Reject
        // anything without code at deploy time rather than after the fact.
        if (gateToken_.code.length == 0) revert NotAContract();
        gateToken = IERC721Balance(gateToken_);
        owner = initialOwner;
        maxClaims = maxClaims_;
        claimingOpen = true;
        emit OwnerChanged(address(0), initialOwner);
    }

    /// @notice True when \`user\` holds at least one gate-token name.
    /// @dev Deliberately a low-level staticcall rather than a direct call. A
    ///      plain external call bubbles up any revert, which would make
    ///      canClaim() -- a view the UI calls to decide whether to show a
    ///      claim button -- throw instead of returning false. A gate that
    ///      cannot answer is treated as "not a holder", never as an error.
    function holdsQieId(address user) public view returns (bool) {
        (bool ok, bytes memory data) = address(gateToken).staticcall(
            abi.encodeWithSelector(IERC721Balance.balanceOf.selector, user)
        );
        if (!ok || data.length < 32) return false;
        return abi.decode(data, (uint256)) > 0;
    }

    /// @notice Whether \`user\` could claim a place right now.
    function canClaim(address user) external view returns (bool) {
        if (!claimingOpen) return false;
        if (claimedAt[user] != 0) return false;
        if (maxClaims != 0 && claimed >= maxClaims) return false;
        return holdsQieId(user);
    }

    /// @notice Claim a place. Requires a QIE ID and one claim per address.
    function claim() external {
        if (!claimingOpen) revert ClaimingClosed();
        if (claimedAt[msg.sender] != 0) revert AlreadyClaimed();
        if (maxClaims != 0 && claimed >= maxClaims) revert AllocationFull();
        if (!holdsQieId(msg.sender)) revert NoQieId();

        claimedAt[msg.sender] = uint64(block.timestamp);
        _members.push(msg.sender);
        claimed += 1;
        emit Claimed(msg.sender, claimed);
    }

    function setClaimingOpen(bool open) external onlyOwner {
        claimingOpen = open;
        emit ClaimingToggled(open);
    }

    function setMaxClaims(uint256 maxClaims_) external onlyOwner {
        maxClaims = maxClaims_;
        emit MaxClaimsChanged(maxClaims_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnerChanged(owner, newOwner);
        owner = newOwner;
    }

    function memberCount() external view returns (uint256) {
        return _members.length;
    }

    /// @notice Paged member list. Deliberately paged: an unbounded getter
    ///         grows until it reverts out-of-gas for every caller.
    function membersPage(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 total = _members.length;
        if (offset >= total) return new address[](0);
        uint256 end = offset + limit;
        if (end > total) end = total;
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            page[i - offset] = _members[i];
        }
    }
}
`;

// All sources are self-contained (NO imports) so they compile with the
// in-browser solc Web Worker, which cannot resolve npm/remote imports.

const ERC20_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract SimpleERC20 {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    address public owner;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    constructor(string memory name_, string memory symbol_, uint256 initialSupply_, address initialOwner_) {
        require(initialOwner_ != address(0), "ZERO_OWNER");
        name = name_;
        symbol = symbol_;
        owner = initialOwner_;
        uint256 supply = initialSupply_ * 10 ** decimals;
        totalSupply = supply;
        balanceOf[initialOwner_] = supply;
        emit Transfer(address(0), initialOwner_, supply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "ALLOWANCE");
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - value;
        _transfer(from, to, value);
        return true;
    }

    function mint(address to, uint256 amount) external onlyOwner {
        require(to != address(0), "ZERO_ADDR");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    /// Hand the mint key to someone else, or to address(0) to give it up for
    /// good and fix the supply.
    function transferOwnership(address newOwner) external onlyOwner {
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function burn(uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "BALANCE");
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        emit Transfer(msg.sender, address(0), amount);
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), "ZERO_ADDR");
        require(balanceOf[from] >= value, "BALANCE");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}`;

const ERC721_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC721Receiver {
    function onERC721Received(address, address, uint256, bytes memory) external returns (bytes4);
}

contract SimpleERC721 {
    string public name;
    string public symbol;
    string private baseURI;
    address public owner;
    uint256 public immutable maxSupply;
    uint256 public nextTokenId;

    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

    constructor(string memory name_, string memory symbol_, string memory baseURI_, uint256 maxSupply_, address initialOwner_) {
        require(initialOwner_ != address(0), "ZERO_OWNER");
        name = name_;
        symbol = symbol_;
        baseURI = baseURI_;
        maxSupply = maxSupply_;
        owner = initialOwner_;
    }

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    function mint(address to) external returns (uint256) {
        require(msg.sender == owner, "NOT_OWNER");
        require(to != address(0), "ZERO_ADDR");
        require(nextTokenId < maxSupply, "SOLD_OUT");
        uint256 id = nextTokenId++;
        ownerOf[id] = to;
        balanceOf[to] += 1;
        emit Transfer(address(0), to, id);
        return id;
    }

    function approve(address to, uint256 tokenId) external {
        address holder = ownerOf[tokenId];
        require(msg.sender == holder || isApprovedForAll[holder][msg.sender], "NOT_AUTHORIZED");
        getApproved[tokenId] = to;
        emit Approval(holder, to, tokenId);
    }

    function setApprovalForAll(address operator, bool approved) external {
        isApprovedForAll[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function transferFrom(address from, address to, uint256 tokenId) public {
        require(ownerOf[tokenId] == from, "WRONG_FROM");
        require(to != address(0), "ZERO_ADDR");
        require(
            msg.sender == from || isApprovedForAll[from][msg.sender] || getApproved[tokenId] == msg.sender,
            "NOT_AUTHORIZED"
        );
        delete getApproved[tokenId];
        balanceOf[from] -= 1;
        balanceOf[to] += 1;
        ownerOf[tokenId] = to;
        emit Transfer(from, to, tokenId);
    }

    function safeTransferFrom(address from, address to, uint256 tokenId) external {
        safeTransferFrom(from, to, tokenId, "");
    }

    /// The four-argument form is part of ERC-721; marketplaces call it.
    function safeTransferFrom(address from, address to, uint256 tokenId, bytes memory data) public {
        transferFrom(from, to, tokenId);
        if (to.code.length != 0) {
            require(
                IERC721Receiver(to).onERC721Received(msg.sender, from, tokenId, data) ==
                    IERC721Receiver.onERC721Received.selector,
                "UNSAFE_RECIPIENT"
            );
        }
    }

    function transferOwnership(address newOwner) external {
        require(msg.sender == owner, "NOT_OWNER");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function tokenURI(uint256 tokenId) external view returns (string memory) {
        require(ownerOf[tokenId] != address(0), "NOT_MINTED");
        return string(abi.encodePacked(baseURI, _toString(tokenId)));
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        // ERC-721, ERC-721 Metadata, ERC-165.
        return id == 0x80ac58cd || id == 0x5b5e139f || id == 0x01ffc9a7;
    }

    function _toString(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 j = v;
        uint256 len;
        while (j != 0) { len++; j /= 10; }
        bytes memory b = new bytes(len);
        while (v != 0) { len--; b[len] = bytes1(uint8(48 + v % 10)); v /= 10; }
        return string(b);
    }
}`;

const MULTISIG_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract MultiSigWallet {
    address[] public owners;
    uint256 public required;
    mapping(address => bool) public isOwner;
    mapping(uint256 => mapping(address => bool)) public confirmed;

    struct Tx { address to; uint256 value; bytes data; bool executed; uint256 confirmations; }
    Tx[] public txs;

    event Submit(uint256 indexed id);
    event Confirm(address indexed owner, uint256 indexed id);
    event Execute(uint256 indexed id);
    event Revoke(address indexed owner, uint256 indexed id);
    event OwnerAdded(address indexed owner);
    event OwnerRemoved(address indexed owner);
    event RequirementChanged(uint256 required);

    modifier onlyOwner() {
        require(isOwner[msg.sender], "NOT_OWNER");
        _;
    }

    /// Owner changes go through the wallet itself: submit a transaction to
    /// this contract's own address and confirm it like any other.
    modifier onlyWallet() {
        require(msg.sender == address(this), "ONLY_WALLET");
        _;
    }

    constructor(address[] memory _owners, uint256 _required) {
        require(_owners.length > 0 && _required > 0 && _required <= _owners.length, "BAD_CONFIG");
        for (uint256 i = 0; i < _owners.length; i++) {
            require(_owners[i] != address(0) && !isOwner[_owners[i]], "BAD_OWNER");
            isOwner[_owners[i]] = true;
        }
        owners = _owners;
        required = _required;
    }

    function submit(address to, uint256 value, bytes calldata data) external onlyOwner returns (uint256) {
        txs.push(Tx(to, value, data, false, 0));
        uint256 id = txs.length - 1;
        emit Submit(id);
        return id;
    }

    function confirm(uint256 id) external onlyOwner {
        require(id < txs.length, "NO_TX");
        require(!txs[id].executed, "EXECUTED");
        require(!confirmed[id][msg.sender], "ALREADY");
        confirmed[id][msg.sender] = true;
        txs[id].confirmations++;
        emit Confirm(msg.sender, id);
    }

    /// Withdraw a confirmation before the transaction runs.
    function revoke(uint256 id) external onlyOwner {
        require(id < txs.length, "NO_TX");
        require(!txs[id].executed, "EXECUTED");
        require(confirmed[id][msg.sender], "NOT_CONFIRMED");
        confirmed[id][msg.sender] = false;
        txs[id].confirmations--;
        emit Revoke(msg.sender, id);
    }

    function addOwner(address owner) external onlyWallet {
        require(owner != address(0) && owner != address(this) && !isOwner[owner], "BAD_OWNER");
        isOwner[owner] = true;
        owners.push(owner);
        emit OwnerAdded(owner);
    }

    function removeOwner(address owner) external onlyWallet {
        require(isOwner[owner], "NOT_OWNER");
        require(owners.length - 1 >= required, "BELOW_THRESHOLD");
        isOwner[owner] = false;
        for (uint256 i = 0; i < owners.length; i++) {
            if (owners[i] == owner) {
                owners[i] = owners[owners.length - 1];
                owners.pop();
                break;
            }
        }
        emit OwnerRemoved(owner);
    }

    function changeRequirement(uint256 newRequired) external onlyWallet {
        require(newRequired > 0 && newRequired <= owners.length, "BAD_CONFIG");
        required = newRequired;
        emit RequirementChanged(newRequired);
    }

    /// Confirmations from people who are owners NOW. A removed owner's
    /// earlier confirmation no longer counts towards the threshold.
    function currentConfirmations(uint256 id) public view returns (uint256 count) {
        for (uint256 i = 0; i < owners.length; i++) {
            if (confirmed[id][owners[i]]) count++;
        }
    }

    function execute(uint256 id) external onlyOwner {
        require(id < txs.length, "NO_TX");
        Tx storage t = txs[id];
        require(!t.executed && currentConfirmations(id) >= required, "NOT_READY");
        t.executed = true;
        (bool ok, ) = t.to.call{value: t.value}(t.data);
        require(ok, "CALL_FAILED");
        emit Execute(id);
    }

    receive() external payable {}
}`;

const STAKING_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// Single-asset staking with per-block rewards.
///
/// Rewards are paid ONLY from a separately accounted reserve that someone
/// funds with fundRewards(). Stakers' principal is never used to pay rewards,
/// even when the staking and reward token are the same token, and a claim
/// larger than the reserve pays what is there and keeps the rest owed.
/// The owner can end the reward period; nothing can touch staked principal.
contract SimpleStaking {
    IERC20 public immutable stakingToken;
    IERC20 public immutable rewardToken;
    uint256 public immutable rewardRatePerBlock;
    address public owner;

    uint256 public totalStaked;
    uint256 public rewardPerTokenStored;
    uint256 public lastUpdateBlock;
    /// Rewards accrue up to this block. Starts open-ended.
    uint256 public rewardEndBlock = type(uint256).max;
    /// Reward tokens deposited for paying rewards and not yet paid out.
    uint256 public rewardReserve;

    mapping(address => uint256) public staked;
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards;

    uint256 private locked = 1;

    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 reward);
    event RewardsFunded(address indexed from, uint256 amount);
    event RewardsEnded(uint256 atBlock);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier nonReentrant() {
        require(locked == 1, "REENTRANT");
        locked = 2;
        _;
        locked = 1;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    constructor(address stakingToken_, address rewardToken_, uint256 rewardRatePerBlock_, address initialOwner_) {
        require(initialOwner_ != address(0), "ZERO_OWNER");
        require(stakingToken_ != address(0) && rewardToken_ != address(0), "ZERO_TOKEN");
        // Bounded so the reward arithmetic cannot overflow and lock withdrawals.
        require(rewardRatePerBlock_ <= 1e30, "RATE_TOO_HIGH");
        stakingToken = IERC20(stakingToken_);
        rewardToken = IERC20(rewardToken_);
        rewardRatePerBlock = rewardRatePerBlock_;
        owner = initialOwner_;
        lastUpdateBlock = block.number;
    }

    function _lastApplicableBlock() internal view returns (uint256) {
        return block.number < rewardEndBlock ? block.number : rewardEndBlock;
    }

    function rewardPerToken() public view returns (uint256) {
        uint256 last = _lastApplicableBlock();
        if (totalStaked == 0 || last <= lastUpdateBlock) return rewardPerTokenStored;
        return rewardPerTokenStored + ((last - lastUpdateBlock) * rewardRatePerBlock * 1e18) / totalStaked;
    }

    function earned(address account) public view returns (uint256) {
        return (staked[account] * (rewardPerToken() - userRewardPerTokenPaid[account])) / 1e18 + rewards[account];
    }

    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateBlock = _lastApplicableBlock();
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    /// Deposit reward tokens. Counted by what actually arrived, so a token
    /// that charges a transfer fee cannot over-credit the reserve.
    function fundRewards(uint256 amount) external nonReentrant {
        require(amount > 0, "ZERO");
        uint256 received = _pull(rewardToken, amount);
        rewardReserve += received;
        emit RewardsFunded(msg.sender, received);
    }

    function stake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        require(amount > 0, "ZERO");
        uint256 received = _pull(stakingToken, amount);
        totalStaked += received;
        staked[msg.sender] += received;
        emit Staked(msg.sender, received);
    }

    function withdraw(uint256 amount) external nonReentrant updateReward(msg.sender) {
        require(amount > 0, "ZERO");
        require(staked[msg.sender] >= amount, "BALANCE");
        totalStaked -= amount;
        staked[msg.sender] -= amount;
        require(stakingToken.transfer(msg.sender, amount), "TRANSFER_FAILED");
        emit Withdrawn(msg.sender, amount);
    }

    function claimReward() external nonReentrant updateReward(msg.sender) {
        uint256 owed = rewards[msg.sender];
        require(owed > 0, "NO_REWARD");
        uint256 reward = owed <= rewardReserve ? owed : rewardReserve;
        require(reward > 0, "RESERVE_EMPTY");
        rewards[msg.sender] = owed - reward;
        rewardReserve -= reward;
        require(rewardToken.transfer(msg.sender, reward), "TRANSFER_FAILED");
        emit RewardPaid(msg.sender, reward);
    }

    /// End the reward period now. Rewards already earned stay claimable.
    function endRewards() external onlyOwner updateReward(address(0)) {
        // Once only: a second call would move the end forward again and pay
        // for the blocks in between.
        require(rewardEndBlock == type(uint256).max, "ALREADY_ENDED");
        rewardEndBlock = block.number;
        emit RewardsEnded(block.number);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "ZERO_OWNER");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function _pull(IERC20 token, uint256 amount) private returns (uint256) {
        uint256 before = token.balanceOf(address(this));
        require(token.transferFrom(msg.sender, address(this), amount), "TRANSFER_FAILED");
        return token.balanceOf(address(this)) - before;
    }
}`;

const TIMELOCK_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract TimelockController {
    uint256 public immutable minDelay;
    mapping(address => bool) public isProposer;
    mapping(address => bool) public isExecutor;
    /// 0: never scheduled. DONE: executed, and can never be scheduled again.
    /// Anything else: the time it becomes executable.
    mapping(bytes32 => uint256) public timestamps;
    uint256 private constant DONE = 1;

    event Scheduled(bytes32 indexed id, address target, uint256 value, uint256 readyAt);
    event Executed(bytes32 indexed id);
    event Cancelled(bytes32 indexed id);

    constructor(uint256 minDelaySeconds, address[] memory proposers, address[] memory executors) {
        require(proposers.length > 0 && executors.length > 0, "NO_ROLES");
        minDelay = minDelaySeconds;
        for (uint256 i = 0; i < proposers.length; i++) {
            require(proposers[i] != address(0), "ZERO_PROPOSER");
            isProposer[proposers[i]] = true;
        }
        for (uint256 i = 0; i < executors.length; i++) {
            require(executors[i] != address(0), "ZERO_EXECUTOR");
            isExecutor[executors[i]] = true;
        }
    }

    /// A proposer can withdraw a scheduled operation before it runs.
    function cancel(bytes32 id) external {
        require(isProposer[msg.sender], "NOT_PROPOSER");
        require(timestamps[id] > DONE, "NOT_SCHEDULED");
        timestamps[id] = 0;
        emit Cancelled(id);
    }

    function hashOperation(address target, uint256 value, bytes calldata data, bytes32 salt)
        public pure returns (bytes32)
    {
        return keccak256(abi.encode(target, value, data, salt));
    }

    function schedule(address target, uint256 value, bytes calldata data, bytes32 salt, uint256 delay) external {
        require(isProposer[msg.sender], "NOT_PROPOSER");
        require(delay >= minDelay, "DELAY_TOO_SHORT");
        bytes32 id = hashOperation(target, value, data, salt);
        require(timestamps[id] == 0, "ALREADY_SCHEDULED_OR_DONE");
        timestamps[id] = block.timestamp + delay;
        emit Scheduled(id, target, value, block.timestamp + delay);
    }

    function execute(address target, uint256 value, bytes calldata data, bytes32 salt) external payable {
        require(isExecutor[msg.sender], "NOT_EXECUTOR");
        bytes32 id = hashOperation(target, value, data, salt);
        uint256 ready = timestamps[id];
        require(ready > DONE && block.timestamp >= ready, "NOT_READY");
        timestamps[id] = DONE;
        (bool ok, ) = target.call{value: value}(data);
        require(ok, "CALL_FAILED");
        emit Executed(id);
    }

    receive() external payable {}
}`;

const MEMBERSHIP_PASS_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract MembershipPass {
    string public name;
    string public symbol;
    address public owner;
    uint256 public durationSeconds;

    mapping(address => uint256) public expiresAt;

    event PassIssued(address indexed holder, uint256 expiresAt);
    event PassRevoked(address indexed holder);
    event OwnerChanged(address indexed newOwner);

    constructor(string memory name_, string memory symbol_, uint256 durationSeconds_, address initialOwner_) {
        require(initialOwner_ != address(0), "ZERO_OWNER");
        require(durationSeconds_ > 0, "ZERO_DURATION");
        name = name_;
        symbol = symbol_;
        durationSeconds = durationSeconds_;
        owner = initialOwner_;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    function issue(address holder) external onlyOwner returns (uint256) {
        require(holder != address(0), "ZERO_HOLDER");
        uint256 base = expiresAt[holder] > block.timestamp ? expiresAt[holder] : block.timestamp;
        uint256 newExpiry = base + durationSeconds;
        expiresAt[holder] = newExpiry;
        emit PassIssued(holder, newExpiry);
        return newExpiry;
    }

    function revoke(address holder) external onlyOwner {
        expiresAt[holder] = 0;
        emit PassRevoked(holder);
    }

    function isValid(address holder) external view returns (bool) {
        return expiresAt[holder] > block.timestamp;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "ZERO_OWNER");
        owner = newOwner;
        emit OwnerChanged(newOwner);
    }
}
`;

const REPUTATION_REGISTRY_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract ReputationRegistry {
    address public owner;
    mapping(address => uint256) public scoreOf;
    mapping(address => bool) public isAttester;

    event ScoreChanged(address indexed subject, uint256 newScore, address indexed attester);
    event AttesterSet(address indexed attester, bool allowed);
    event OwnerChanged(address indexed newOwner);

    constructor(address initialOwner_) {
        require(initialOwner_ != address(0), "ZERO_OWNER");
        owner = initialOwner_;
        isAttester[initialOwner_] = true;
        emit AttesterSet(initialOwner_, true);
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "NOT_OWNER");
        _;
    }

    modifier onlyAttester() {
        require(isAttester[msg.sender], "NOT_ATTESTER");
        _;
    }

    function setAttester(address attester, bool allowed) external onlyOwner {
        require(attester != address(0), "ZERO_ATTESTER");
        isAttester[attester] = allowed;
        emit AttesterSet(attester, allowed);
    }

    function award(address subject, uint256 points) external onlyAttester {
        require(subject != address(0), "ZERO_SUBJECT");
        require(points > 0, "ZERO_POINTS");
        uint256 next = scoreOf[subject] + points;
        scoreOf[subject] = next;
        emit ScoreChanged(subject, next, msg.sender);
    }

    function slash(address subject, uint256 points) external onlyAttester {
        uint256 current = scoreOf[subject];
        uint256 next = points >= current ? 0 : current - points;
        scoreOf[subject] = next;
        emit ScoreChanged(subject, next, msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "ZERO_OWNER");
        owner = newOwner;
        emit OwnerChanged(newOwner);
    }
}
`;

const SOULBOUND_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract SoulboundNFT {
    string public name;
    string public symbol;
    address public owner;
    uint256 public nextTokenId;

    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public balanceOf;

    event Mint(address indexed to, uint256 indexed tokenId);
    // ERC-721's Transfer, so wallets and indexers see the mint, and ERC-5192's
    // Locked, which says the token can never move.
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Locked(uint256 tokenId);

    constructor(string memory name_, string memory symbol_, address initialOwner_) {
        require(initialOwner_ != address(0), "ZERO_OWNER");
        name = name_;
        symbol = symbol_;
        owner = initialOwner_;
    }

    function mint(address to) external returns (uint256) {
        require(msg.sender == owner, "NOT_OWNER");
        require(to != address(0), "ZERO_ADDR");
        uint256 id = nextTokenId++;
        ownerOf[id] = to;
        balanceOf[to] += 1;
        emit Mint(to, id);
        emit Transfer(address(0), to, id);
        emit Locked(id);
        return id;
    }

    /// ERC-5192: every token is locked to its holder for good.
    function locked(uint256 tokenId) external view returns (bool) {
        require(ownerOf[tokenId] != address(0), "NOT_MINTED");
        return true;
    }

    // ERC-165: ERC-165 itself, ERC-721 (so wallets display it) and ERC-5192.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0xb45a3c0e;
    }

    function getApproved(uint256) external pure returns (address) {
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    // Soulbound: tokens can never be transferred or approved once minted.
    function transferFrom(address, address, uint256) external pure {
        revert("SOULBOUND");
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert("SOULBOUND");
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert("SOULBOUND");
    }

    function approve(address, uint256) external pure {
        revert("SOULBOUND");
    }

    function setApprovalForAll(address, bool) external pure {
        revert("SOULBOUND");
    }
}`;

const SPLITTER_SRC = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract PaymentSplitter {
    address[] public payees;
    uint256 public totalShares;
    uint256 public totalReleased;
    mapping(address => uint256) public shares;
    mapping(address => uint256) public released;

    event PaymentReceived(address from, uint256 amount);
    event PaymentReleased(address to, uint256 amount);

    constructor(address[] memory payees_, uint256[] memory shares_) {
        require(payees_.length == shares_.length && payees_.length > 0, "BAD_INPUT");
        for (uint256 i = 0; i < payees_.length; i++) {
            address account = payees_[i];
            uint256 sh = shares_[i];
            require(account != address(0) && sh > 0 && shares[account] == 0, "BAD_PAYEE");
            payees.push(account);
            shares[account] = sh;
            totalShares += sh;
        }
    }

    receive() external payable {
        emit PaymentReceived(msg.sender, msg.value);
    }

    function releasable(address account) public view returns (uint256) {
        uint256 totalReceived = address(this).balance + totalReleased;
        return (totalReceived * shares[account]) / totalShares - released[account];
    }

    function release(address account) external {
        require(shares[account] > 0, "NO_SHARES");
        uint256 payment = releasable(account);
        require(payment > 0, "NOT_DUE");
        released[account] += payment;
        totalReleased += payment;
        (bool ok, ) = payable(account).call{value: payment}("");
        require(ok, "TRANSFER_FAILED");
        emit PaymentReleased(account, payment);
    }
}`;

export const TEMPLATES: Template[] = [
  {
    id: "membership-pass",
    name: "MembershipPass",
    displayName: "Membership Pass",
    category: "Utility",
    description:
      "A time-limited membership pass. The owner issues passes that expire, and expiry extends rather than resets when renewed early.",
    longDescription:
      "For subscriptions, cohort access and gated features. isValid(holder) is a single call any other contract or frontend can gate on. Renewing before expiry extends from the existing expiry, so a member who renews early is not penalised; renewing after it lapsed starts from now.",
    tags: ["Membership", "Access", "Identity"],
    verified: true,
    deployCount: 0,
    author: "DevStation",
    version: "1.0.0",
    // Measured in a local EVM at the shanghai hardfork, including the
    // 200-gas-per-byte code deposit an execution-only measurement misses.
    // Rounded up for headroom.
    estimatedGas: 780000,
    solidity: MEMBERSHIP_PASS_SRC,
    abi: '[{"inputs":[{"internalType":"string","name":"name_","type":"string"},{"internalType":"string","name":"symbol_","type":"string"},{"internalType":"uint256","name":"durationSeconds_","type":"uint256"},{"internalType":"address","name":"initialOwner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"newOwner","type":"address"}],"name":"OwnerChanged","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"holder","type":"address"},{"indexed":false,"internalType":"uint256","name":"expiresAt","type":"uint256"}],"name":"PassIssued","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"holder","type":"address"}],"name":"PassRevoked","type":"event"},{"inputs":[],"name":"durationSeconds","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"","type":"address"}],"name":"expiresAt","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"holder","type":"address"}],"name":"isValid","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"holder","type":"address"}],"name":"issue","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"name","outputs":[{"internalType":"string","name":"","type":"string"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"owner","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"holder","type":"address"}],"name":"revoke","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"symbol","outputs":[{"internalType":"string","name":"","type":"string"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"newOwner","type":"address"}],"name":"transferOwnership","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      { name: "name_", label: "Name", type: "string", placeholder: "Builder Pass" },
      { name: "symbol_", label: "Symbol", type: "string", placeholder: "QPASS" },
      {
        name: "durationSeconds_",
        label: "Pass duration (seconds)",
        type: "uint",
        placeholder: "2592000",
      },
      { name: "initialOwner_", label: "Owner", type: "address", placeholder: "0x..." },
    ],
  },
  {
    id: "reputation-registry",
    name: "ReputationRegistry",
    displayName: "Reputation Registry",
    category: "Utility",
    description:
      "An onchain reputation score with delegated attesters. Points are awarded and slashed by approved addresses, never by the subject.",
    longDescription:
      "Scores are non-transferable and live against an address, so reputation cannot be bought or moved. The owner appoints attesters; only they can change a score. Slashing floors at zero rather than underflowing, so a large slash cannot wrap a score to an enormous number.",
    tags: ["Reputation", "Identity", "Non-transferable"],
    verified: true,
    deployCount: 0,
    author: "DevStation",
    version: "1.0.0",
    // Measured the same way as membership-pass, code deposit included.
    estimatedGas: 800000,
    solidity: REPUTATION_REGISTRY_SRC,
    abi: '[{"inputs":[{"internalType":"address","name":"initialOwner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"attester","type":"address"},{"indexed":false,"internalType":"bool","name":"allowed","type":"bool"}],"name":"AttesterSet","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"newOwner","type":"address"}],"name":"OwnerChanged","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"subject","type":"address"},{"indexed":false,"internalType":"uint256","name":"newScore","type":"uint256"},{"indexed":true,"internalType":"address","name":"attester","type":"address"}],"name":"ScoreChanged","type":"event"},{"inputs":[{"internalType":"address","name":"subject","type":"address"},{"internalType":"uint256","name":"points","type":"uint256"}],"name":"award","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"address","name":"","type":"address"}],"name":"isAttester","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"owner","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"","type":"address"}],"name":"scoreOf","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"attester","type":"address"},{"internalType":"bool","name":"allowed","type":"bool"}],"name":"setAttester","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"address","name":"subject","type":"address"},{"internalType":"uint256","name":"points","type":"uint256"}],"name":"slash","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"address","name":"newOwner","type":"address"}],"name":"transferOwnership","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [{ name: "initialOwner_", label: "Owner", type: "address", placeholder: "0x..." }],
  },
  {
    id: "qie-id-gate",
    name: "QieIdGatedAllowlist",
    displayName: "QIE ID Gated Allowlist",
    category: "Utility",
    description:
      "An allowlist only holders of a QIE ID (.qie) name can claim a place on, with an optional cap and an onchain member record.",
    longDescription:
      "Gates access on holding a QIE ID name: the check is balanceOf(user) > 0 against the .qie ERC-721, the sound onchain check for that registry: token ids cannot be worked out from a name (ownerOf answers only for an id already known, and a guessed id reverts), tokenURI is empty, and ENS-style resolution reverts. Useful for allowlists, early access, or any perk you want to reserve for people who hold a .qie name. The registry is a constructor argument, so the same contract gates on any ERC-721 on any network.",
    tags: ["QIE ID", "Access Control", "Allowlist", "Identity"],
    verified: true,
    deployCount: 0,
    solidity: QIE_ID_GATE_SRC,
    abi: '[{"inputs":[{"internalType":"address","name":"gateToken_","type":"address"},{"internalType":"address","name":"initialOwner","type":"address"},{"internalType":"uint256","name":"maxClaims_","type":"uint256"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[],"name":"AllocationFull","type":"error"},{"inputs":[],"name":"AlreadyClaimed","type":"error"},{"inputs":[],"name":"ClaimingClosed","type":"error"},{"inputs":[],"name":"NoQieId","type":"error"},{"inputs":[],"name":"NotAContract","type":"error"},{"inputs":[],"name":"NotOwner","type":"error"},{"inputs":[],"name":"ZeroAddress","type":"error"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"member","type":"address"},{"indexed":false,"internalType":"uint256","name":"position","type":"uint256"}],"name":"Claimed","type":"event"},{"anonymous":false,"inputs":[{"indexed":false,"internalType":"bool","name":"open","type":"bool"}],"name":"ClaimingToggled","type":"event"},{"anonymous":false,"inputs":[{"indexed":false,"internalType":"uint256","name":"maxClaims","type":"uint256"}],"name":"MaxClaimsChanged","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"address","name":"previousOwner","type":"address"},{"indexed":true,"internalType":"address","name":"newOwner","type":"address"}],"name":"OwnerChanged","type":"event"},{"inputs":[{"internalType":"address","name":"user","type":"address"}],"name":"canClaim","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"claim","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"claimed","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"","type":"address"}],"name":"claimedAt","outputs":[{"internalType":"uint64","name":"","type":"uint64"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"claimingOpen","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"gateToken","outputs":[{"internalType":"contract IERC721Balance","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"user","type":"address"}],"name":"holdsQieId","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"maxClaims","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"memberCount","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"offset","type":"uint256"},{"internalType":"uint256","name":"limit","type":"uint256"}],"name":"membersPage","outputs":[{"internalType":"address[]","name":"page","type":"address[]"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"owner","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bool","name":"open","type":"bool"}],"name":"setClaimingOpen","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"uint256","name":"maxClaims_","type":"uint256"}],"name":"setMaxClaims","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"address","name":"newOwner","type":"address"}],"name":"transferOwnership","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      {
        name: "gateToken_",
        label: "Gate Token (ERC-721)",
        type: "address",
        defaultFrom: "qieId",
        helper:
          "Holders of this NFT may claim. Pre-filled with the QIE ID (.qie) registry on QIE Mainnet.",
      },
      {
        name: "initialOwner",
        label: "Owner",
        type: "address",
        defaultFrom: "wallet",
        helper: "Can open or close claiming and change the cap.",
      },
      {
        name: "maxClaims_",
        label: "Max Claims",
        type: "uint",
        placeholder: "0",
        emptyMeans: "0",
        helper: "Maximum places. Use 0 for unlimited.",
      },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 1380000,
  },
  {
    id: "simple-erc20",
    name: "SimpleERC20",
    displayName: "ERC-20 Token",
    category: "Token Standards",
    description:
      "A standard ERC-20 fungible token with configurable name, symbol, total supply, owner-only minting, and public burning.",
    longDescription:
      "The most common starting point for any token project. Self-contained (no library imports) so it compiles and deploys directly. Compatible with every DEX, wallet, and indexer.",
    tags: ["ERC-20", "Mintable", "Burnable", "Ownable"],
    verified: true,
    deployCount: 0,
    solidity: ERC20_SRC,
    abi: '[{"inputs":[{"name":"name_","type":"string"},{"name":"symbol_","type":"string"},{"name":"initialSupply_","type":"uint256"},{"name":"initialOwner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"to","type":"address"},{"name":"value","type":"uint256"}],"name":"transfer","outputs":[{"type":"bool"}],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"to","type":"address"},{"name":"amount","type":"uint256"}],"name":"mint","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"amount","type":"uint256"}],"name":"burn","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      {
        name: "name_",
        label: "Token Name",
        type: "string",
        placeholder: "e.g. My QIE Token",
        helper: "The full name of your token. This is permanent.",
      },
      {
        name: "symbol_",
        label: "Token Symbol",
        type: "string",
        placeholder: "e.g. MQT",
        maxLength: 8,
        uppercase: true,
        helper: "Ticker symbol. Conventionally 3-5 characters.",
      },
      {
        name: "initialSupply_",
        label: "Initial Supply",
        type: "uint",
        placeholder: "1000000",
        helper: "Whole tokens to mint at deploy. Contract handles 18 decimals.",
      },
      {
        name: "initialOwner_",
        label: "Owner",
        type: "address",
        placeholder: "0x...",
        helper:
          "Receives the full initial supply and controls minting. Defaults to your connected wallet.",
      },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 720000,
  },
  {
    id: "simple-erc721",
    name: "SimpleERC721",
    displayName: "NFT Collection",
    category: "NFT",
    description:
      "A standard ERC-721 collection with base URI, max supply cap, and owner-controlled sequential minting.",
    longDescription:
      "Self-contained ERC-721 ready for collections, identity tokens, or access passes. Sequential token IDs starting at 0, with safe-transfer receiver checks.",
    tags: ["ERC-721", "NFT", "Collection"],
    verified: true,
    deployCount: 0,
    solidity: ERC721_SRC,
    abi: '[{"inputs":[{"name":"name_","type":"string"},{"name":"symbol_","type":"string"},{"name":"baseURI_","type":"string"},{"name":"maxSupply_","type":"uint256"},{"name":"initialOwner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"to","type":"address"}],"name":"mint","outputs":[{"type":"uint256"}],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      { name: "name_", label: "Collection Name", type: "string", placeholder: "e.g. QIE Genesis" },
      {
        name: "symbol_",
        label: "Symbol",
        type: "string",
        placeholder: "QGEN",
        maxLength: 8,
        uppercase: true,
      },
      {
        name: "baseURI_",
        label: "Base URI",
        type: "string",
        placeholder: "ipfs://CID/",
        helper: "Token metadata base. Trailing slash recommended.",
      },
      { name: "maxSupply_", label: "Max Supply", type: "uint", placeholder: "10000" },
      {
        name: "initialOwner_",
        label: "Owner",
        type: "address",
        placeholder: "0x...",
        helper: "Controls minting. Defaults to your connected wallet.",
      },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 1100000,
  },
  {
    id: "multisig-wallet",
    name: "MultiSigWallet",
    category: "Governance",
    description:
      "A multi-signature wallet requiring M of N owner approvals to execute any transaction.",
    longDescription:
      "Secure treasury management for teams and DAOs. Each owner can submit and confirm transactions; execution requires the configured threshold.",
    tags: ["Multisig", "Treasury", "DAO"],
    verified: true,
    deployCount: 0,
    solidity: MULTISIG_SRC,
    abi: '[{"inputs":[{"name":"_owners","type":"address[]"},{"name":"_required","type":"uint256"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"to","type":"address"},{"name":"value","type":"uint256"},{"name":"data","type":"bytes"}],"name":"submit","outputs":[{"type":"uint256"}],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"id","type":"uint256"}],"name":"confirm","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"id","type":"uint256"}],"name":"execute","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      {
        name: "_owners",
        label: "Owners",
        type: "address[]",
        helper: "Addresses authorized to confirm transactions.",
      },
      {
        name: "_required",
        label: "Required Confirmations",
        type: "uint",
        placeholder: "2",
        helper: "Must be ≤ number of owners.",
      },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 980000,
  },
  {
    id: "simple-staking",
    name: "SimpleStaking",
    category: "DeFi",
    description:
      "Single-asset staking. Users deposit an ERC-20 token and earn a second token as rewards per block.",
    longDescription:
      "Standard reward-per-token accounting with a configurable reward rate per block. Stake, withdraw, and claim rewards. Rewards are paid only from a reserve funded with fundRewards(), never from stakers' deposits, and the owner can end the reward period.",
    tags: ["Staking", "Yield", "DeFi"],
    verified: true,
    deployCount: 0,
    solidity: STAKING_SRC,
    abi: '[{"inputs":[{"name":"stakingToken_","type":"address"},{"name":"rewardToken_","type":"address"},{"name":"rewardRatePerBlock_","type":"uint256"},{"name":"initialOwner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"amount","type":"uint256"}],"name":"stake","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"amount","type":"uint256"}],"name":"withdraw","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"claimReward","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"amount","type":"uint256"}],"name":"fundRewards","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"endRewards","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      { name: "stakingToken_", label: "Staking Token", type: "address" },
      { name: "rewardToken_", label: "Reward Token", type: "address" },
      {
        name: "rewardRatePerBlock_",
        label: "Reward Rate / Block (wei)",
        type: "uint",
        placeholder: "1000000000000000000",
      },
      {
        name: "initialOwner_",
        label: "Owner",
        type: "address",
        placeholder: "0x...",
        helper: "Defaults to your connected wallet.",
      },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 940000,
  },
  {
    id: "timelock-controller",
    name: "TimelockController",
    category: "Governance",
    description: "Enforces a mandatory delay between proposing and executing on-chain actions.",
    longDescription:
      "Proposers schedule operations that can only be executed after the minimum delay elapses. Used by DAOs to give token holders time to react before significant changes take effect.",
    tags: ["Timelock", "DAO", "Governance"],
    verified: true,
    deployCount: 0,
    solidity: TIMELOCK_SRC,
    abi: '[{"inputs":[{"name":"minDelaySeconds","type":"uint256"},{"name":"proposers","type":"address[]"},{"name":"executors","type":"address[]"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"target","type":"address"},{"name":"value","type":"uint256"},{"name":"data","type":"bytes"},{"name":"salt","type":"bytes32"},{"name":"delay","type":"uint256"}],"name":"schedule","outputs":[],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      {
        name: "minDelaySeconds",
        label: "Min Delay (seconds)",
        type: "uint",
        placeholder: "172800",
      },
      { name: "proposers", label: "Proposers", type: "address[]" },
      { name: "executors", label: "Executors", type: "address[]" },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 900000,
  },
  {
    id: "soulbound-nft",
    name: "SoulboundNFT",
    displayName: "Soulbound NFT",
    category: "NFT",
    description: "A non-transferable token. Once minted, it permanently belongs to the recipient.",
    longDescription:
      "Ideal for identity tokens, achievement badges, and reputation markers. All transfer and approval functions revert by design.",
    tags: ["Soulbound", "Identity", "Non-transferable"],
    verified: true,
    deployCount: 0,
    solidity: SOULBOUND_SRC,
    abi: '[{"inputs":[{"name":"name_","type":"string"},{"name":"symbol_","type":"string"},{"name":"initialOwner_","type":"address"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"to","type":"address"}],"name":"mint","outputs":[{"type":"uint256"}],"stateMutability":"nonpayable","type":"function"}]',
    args: [
      { name: "name_", label: "Name", type: "string", placeholder: "QIE Builder Badge" },
      {
        name: "symbol_",
        label: "Symbol",
        type: "string",
        maxLength: 8,
        uppercase: true,
        placeholder: "QBB",
      },
      {
        name: "initialOwner_",
        label: "Owner",
        type: "address",
        placeholder: "0x...",
        helper: "Controls minting. Defaults to your connected wallet.",
      },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 620000,
  },
  {
    id: "payment-splitter",
    name: "PaymentSplitter",
    category: "Utility",
    description:
      "Automatically splits incoming native payments among recipients by configurable shares.",
    longDescription:
      "Pull-based: send native QIE to the contract, and each recipient claims their proportional share via release().",
    tags: ["Payment", "Splits", "Utility"],
    verified: true,
    deployCount: 0,
    solidity: SPLITTER_SRC,
    abi: '[{"inputs":[{"name":"payees_","type":"address[]"},{"name":"shares_","type":"uint256[]"}],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[{"name":"account","type":"address"}],"name":"release","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"name":"account","type":"address"}],"name":"releasable","outputs":[{"type":"uint256"}],"stateMutability":"view","type":"function"}]',
    args: [
      { name: "payees_", label: "Payees", type: "address[]" },
      { name: "shares_", label: "Shares (per payee)", type: "uint[]" },
    ],
    author: "DevStation",
    version: "1.0.0",
    estimatedGas: 760000,
  },
  ...QIE_TEMPLATES,
];

export function getTemplate(id: string) {
  return TEMPLATES.find((t) => t.id === id);
}

/** Name to show a user for a template, in that chain's vocabulary:
 *  "ERC-20 Token" on a non-QIE chain, "QIE-20 Token" on QIE.
 *  Never pass this to the compiler or the verifier: those need `template.name`. */
export function templateLabel(t: Pick<Template, "name" | "displayName">, chainId: number): string {
  return applyTerminology(t.displayName ?? t.name, chainId);
}

// Display labels for the category values. The raw TemplateCategory strings are
// FUNCTIONAL: they are persisted in localStorage on user-submitted templates
// and compared for equality when filtering, so they are never renamed; only
// what we print changes.
const CATEGORY_LABELS_QIE: Partial<Record<TemplateCategory, string>> = {
  "Token Standards": "QIE Token Standards",
  NFT: "QIE NFT",
};

/** Display label for a category, QIE-native on QIE chains. */
export function categoryLabel(cat: "All" | TemplateCategory, isQie: boolean): string {
  if (cat === "All" || !isQie) return cat;
  return CATEGORY_LABELS_QIE[cat] ?? cat;
}

export const CATEGORIES: ("All" | TemplateCategory)[] = [
  "All",
  "Token Standards",
  "DeFi",
  "Governance",
  "Utility",
  "NFT",
  "Custom",
];

export function categoryColor(cat: TemplateCategory): string {
  switch (cat) {
    case "Token Standards":
      return "text-cat-token border-cat-token/40 bg-cat-token/10";
    case "DeFi":
      return "text-cat-defi border-cat-defi/40 bg-cat-defi/10";
    case "Governance":
      return "text-cat-gov border-cat-gov/40 bg-cat-gov/10";
    case "Utility":
      return "text-cat-util border-cat-util/40 bg-cat-util/10";
    case "NFT":
      return "text-cat-nft border-cat-nft/40 bg-cat-nft/10";
    case "Custom":
      return "text-cat-custom border-cat-custom/40 bg-cat-custom/10";
  }
}
