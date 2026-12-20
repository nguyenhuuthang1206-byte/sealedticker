// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPortalTypes, IPortal} from "./flap/IPortal.sol";
import {Distribution, DistributionTarget} from "./flap/Distribution.sol";
import {IStrategy} from "./flap/IStrategy.sol";
import {LauncherBase} from "./flap/LauncherBase.sol";
import {LauncherDescription} from "./flap/LauncherHelper.sol";
import {LaunchExtensionHelper} from "./flap/LaunchExtensionHelper.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice A crowd raise for a Flap Pool Launch whose token identity stays sealed until the raise is full.
///         Public from the first block: target, deadlines, taxes, supply split. Sealed: name, symbol and
///         metadata. Nobody can take anything out of the raise: it either seeds the pool or is refunded.
contract SealedLauncher is LauncherBase, IStrategy {
    using SafeERC20 for IERC20;

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 ether;
    uint256 public constant POOL_TOKEN = TOTAL_SUPPLY / 2;
    uint256 public constant BACKER_TOKEN = TOTAL_SUPPLY - POOL_TOKEN;
    uint16 public constant TAX_BPS = 100; // 1% buy and sell, all of it back into liquidity
    uint32 public constant TAX_DURATION = 30 days;

    address public immutable hub;
    address public immutable creator;
    bytes32 public immutable seal;
    uint256 public immutable targetRaise;
    uint256 public immutable saleDeadline;
    uint32 public immutable revealWindow;

    uint256 public raised;
    uint256 public revealBy; // set by the contribution that fills the raise
    mapping(address => uint256) public contributions;
    mapping(address => bool) public claimed;

    address public token;
    address public pool;
    string private revealedName;
    string private revealedSymbol;
    bool private launching;

    event Contributed(address indexed account, uint256 amount);
    event Filled(uint256 revealBy);
    event Revealed(address indexed token, address indexed pool, string name, string symbol, string meta, bytes32 blind);
    event Claimed(address indexed account, uint256 amount);
    event Refunded(address indexed account, uint256 amount);

    error InvalidConfig();
    error SaleClosed();
    error BadAmount();
    error NotFilled();
    error RevealClosed();
    error SealMismatch();
    error AlreadyLaunched();
    error RefundUnavailable();
    error NothingToClaim();
    error Unauthorized();

    constructor(address hub_, address creator_, bytes32 seal_, uint256 target_, uint32 saleDuration_, uint32 revealWindow_) {
        if (seal_ == bytes32(0) || target_ == 0 || saleDuration_ == 0 || revealWindow_ < 1 hours) {
            revert InvalidConfig();
        }
        hub = hub_;
        creator = creator_;
        seal = seal_;
        targetRaise = target_;
        saleDeadline = block.timestamp + saleDuration_;
        revealWindow = revealWindow_;
    }

    /// @notice The commitment a creator publishes. `blind` must be 32 random bytes, otherwise a short
    ///         ticker can be guessed by hashing a dictionary.
    function computeSeal(address creator_, string memory name, string memory symbol, string memory meta, bytes32 blind)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, creator_, name, symbol, meta, blind));
    }

    function contribute() external payable {
        if (token != address(0) || block.timestamp >= saleDeadline) revert SaleClosed();
        if (msg.value == 0 || raised + msg.value > targetRaise) revert BadAmount();
        raised += msg.value;
        contributions[msg.sender] += msg.value;
        emit Contributed(msg.sender, msg.value);
        if (raised == targetRaise) {
            revealBy = block.timestamp + revealWindow;
            emit Filled(revealBy);
        }
    }

    /// @notice Open the seal and launch. Anyone holding the opening may call it: every economic term is
    ///         already fixed, so the caller only picks the vanity salt the Portal requires.
    function reveal(string calldata name, string calldata symbol, string calldata meta, bytes32 blind, bytes32 salt)
        external
    {
        if (token != address(0) || launching) revert AlreadyLaunched();
        if (raised != targetRaise) revert NotFilled();
        if (block.timestamp >= revealBy) revert RevealClosed();
        if (computeSeal(creator, name, symbol, meta, blind) != seal) revert SealMismatch();

        revealedName = name;
        revealedSymbol = symbol;

        IPortalTypes.CreateTaxTokenParams memory p;
        p.name = name;
        p.symbol = symbol;
        p.meta = meta;
        p.totalSupply = TOTAL_SUPPLY;
        p.salt = salt;
        p.poolQuote = targetRaise;
        p.poolToken = POOL_TOKEN;
        p.buyTaxRate = TAX_BPS;
        p.sellTaxRate = TAX_BPS;
        p.taxDuration = TAX_DURATION;
        p.antiFarmerDuration = 1 days;
        p.feeConfigs = new IPortalTypes.FeeConfig[](1);
        p.feeConfigs[0] = IPortalTypes.FeeConfig({feeType: IPortalTypes.FeeSlotType.LP_BPS, bps: 10_000, configData: ""});
        p.exemptAddrs = new address[](0);
        (p.extensionID, p.extensionData) = LaunchExtensionHelper.encodeCreator(creator);

        Distribution memory dist = Distribution({
            target: DistributionTarget.EXPLICIT,
            strategy: address(this),
            amount: uint128(BACKER_TOKEN),
            configData: ""
        });
        IPortalTypes.CreatorBuyParams memory noBuy;

        launching = true;
        (address token_, address pool_) = IPortal(hub).launchTaxTokenV2{value: targetRaise}(p, dist, noBuy);
        launching = false;
        token = token_;
        pool = pool_;
        emit Revealed(token_, pool_, name, symbol, meta, blind);
    }

    /// @dev Portal callback during `reveal`: take custody of the backers' half.
    function initializeDistribution(address token_, uint256 amount, bytes calldata, bytes32) external onlyHub {
        if (!launching || amount != BACKER_TOKEN) revert Unauthorized();
        IERC20(token_).safeTransferFrom(msg.sender, address(this), amount);
        emit FlapDistributionInitialized(token_, amount);
    }

    function claim() external {
        uint256 put = contributions[msg.sender];
        if (token == address(0) || put == 0 || claimed[msg.sender]) revert NothingToClaim();
        claimed[msg.sender] = true;
        uint256 amount = (put * BACKER_TOKEN) / targetRaise;
        IERC20(token).safeTransfer(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @notice Money back if the raise misses its target, or if nobody opens the seal in time.
    function refund() external {
        bool missed = raised < targetRaise && block.timestamp >= saleDeadline && revealBy == 0;
        bool silent = revealBy != 0 && block.timestamp >= revealBy;
        if (token != address(0) || launching || !(missed || silent)) revert RefundUnavailable();
        uint256 amount = contributions[msg.sender];
        if (amount == 0) revert RefundUnavailable();
        contributions[msg.sender] = 0;
        raised -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "transfer failed");
        emit Refunded(msg.sender, amount);
    }

    function _getHub() internal view override returns (address) {
        return hub;
    }

    function _description() internal view override returns (LauncherDescription memory d) {
        bool open = token != address(0);
        d.name = open ? revealedName : "Sealed launch";
        d.symbol = open ? revealedSymbol : "SEALED";
        d.targetRaise = targetRaise;
        d.poolTokenRatio = 0.5 ether;
        d.titleEn = "Sealed-identity raise: terms public, name hidden until the raise is full";
        d.titleZh = unicode"密封身份募资：条款公开，代币名称在募满后揭示";
        d.summaryEn = "Back the terms, not the hype. The raise seeds the pool, 50% of supply goes to backers, 1% tax returns to liquidity. No creator share. Refund if not filled or not revealed.";
        d.summaryZh = unicode"募资全部进入流动池，50% 代币归支持者，1% 税回流流动性，创建者不抽成；未募满或未揭示可退款。";
    }
}
