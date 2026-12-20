const assert = require("node:assert");
const fs = require("node:fs");
const { ethers, network } = require("hardhat");

const PORTAL = "0x000042108465206185A077Edc3F3fd2b49060000";
const TOKEN_IMPL = "0x7777c57ff7dc441c1715b2e36fa581c48B782222";
const initCodeHash = ethers.keccak256(
  "0x3d602d80600a3d3981f3363d3d373d3d3d363d73" + TOKEN_IMPL.slice(2) + "5af43d82803e903d91602b57fd5bf3");

function mineSalt(seed) {
  for (let i = 0; ; i++) {
    const salt = ethers.solidityPackedKeccak256(["bytes32", "uint256"], [seed, i]);
    if (ethers.getCreate2Address(PORTAL, salt, initCodeHash).endsWith("7777")) return salt;
  }
}

const trace = [];
const log = async (label, tx) => {
  const r = await (await tx).wait();
  trace.push({ step: label, gas: Number(r.gasUsed), block: r.blockNumber });
  return r;
};

describe("SealedTicker on a fork of BSC testnet (live Flap Pool Launch Portal)", function () {
  this.timeout(600000);
  let creator, alice, bob, outsider, portal, factory, forkBlock;
  const secret = { name: "Quiet Otter", symbol: "OTTER", meta: "bafkreiexample", blind: ethers.hexlify(ethers.randomBytes(32)) };
  const TARGET = ethers.parseEther("10");

  before(async () => {
    [creator, alice, bob, outsider] = await ethers.getSigners();
    for (const s of [creator, alice, bob, outsider])
      await network.provider.send("hardhat_setBalance", [s.address, "0x" + (10n ** 21n).toString(16)]);
    forkBlock = await ethers.provider.getBlockNumber();
    portal = await ethers.getContractAt("src/flap/IPortal.sol:IPortal", PORTAL);
    factory = await (await ethers.getContractFactory("SealedLauncherFactory")).deploy();
    await factory.waitForDeployment();
  });

  const sealOf = (s) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint256", "address", "string", "string", "string", "bytes32"], [97, creator.address, s.name, s.symbol, s.meta, s.blind]));

  async function newLauncher(window = 3600) {
    const data = ethers.AbiCoder.defaultAbiCoder().encode(
      ["tuple(bytes32,uint256,uint32,uint32)"], [[sealOf(secret), TARGET, 86400, window]]);
    const fee = await portal.SALT_LOCK_FEE();
    const r = await log("create launcher via Portal.newLauncher", portal.connect(creator).newLauncher(await factory.getAddress(), data, { value: 0n }));
    const ev = r.logs.map((l) => { try { return portal.interface.parseLog(l); } catch { return null; } }).filter(Boolean);
    const topic = ethers.id("FlapNewLauncherCreated(address,address,address,string)");
    const created = r.logs.find((l) => l.address === PORTAL && l.topics[0] === topic);
    const [addr, , , description] = ethers.AbiCoder.defaultAbiCoder().decode(["address", "address", "address", "string"], created.data);
    return { launcher: await ethers.getContractAt("SealedLauncher", addr), description, fee, ev };
  }
  const salt = () => mineSalt(ethers.hexlify(ethers.randomBytes(32)));
  const open = (l, who, s = secret) => l.connect(who).reveal(s.name, s.symbol, s.meta, s.blind, salt());

  it("publishes terms but not the identity", async () => {
    const { launcher, description } = await newLauncher();
    assert.ok(description.includes('"symbol":"SEALED"'));
    assert.ok(!description.includes("OTTER") && !description.includes("Otter"));
    assert.strictEqual(await launcher.seal(), sealOf(secret));
    assert.strictEqual(await launcher.computeSeal(creator.address, secret.name, secret.symbol, secret.meta, secret.blind), sealOf(secret));
  });

  it("fills, opens the seal, launches into a Flap pool and pays backers", async () => {
    const { launcher } = await newLauncher();
    await assert.rejects(open(launcher, creator), /NotFilled/);
    await log("alice contributes 4 BNB", launcher.connect(alice).contribute({ value: ethers.parseEther("4") }));
    await assert.rejects(launcher.connect(bob).contribute({ value: ethers.parseEther("7") }), /BadAmount/);
    await log("bob contributes 6 BNB", launcher.connect(bob).contribute({ value: ethers.parseEther("6") }));
    await assert.rejects(launcher.connect(alice).refund(), /RefundUnavailable/);
    await assert.rejects(open(launcher, creator, { ...secret, symbol: "OTTR" }), /SealMismatch/);
    await log("opening revealed, token launched", open(launcher, outsider));
    const token = await ethers.getContractAt("@openzeppelin/contracts/token/ERC20/IERC20.sol:IERC20", await launcher.token());
    assert.ok((await launcher.token()).endsWith("7777"));
    assert.notStrictEqual(await launcher.pool(), ethers.ZeroAddress);
    assert.ok((await launcher.description()).includes('"symbol":"OTTER"'));
    await log("alice claims", launcher.connect(alice).claim());
    await log("bob claims", launcher.connect(bob).claim());
    assert.strictEqual(await token.balanceOf(alice.address), ethers.parseEther("200000000"));
    assert.strictEqual(await token.balanceOf(bob.address), ethers.parseEther("300000000"));
    assert.strictEqual(await token.balanceOf(creator.address), 0n);
    await assert.rejects(launcher.connect(alice).claim(), /NothingToClaim/);
    await assert.rejects(open(launcher, creator), /AlreadyLaunched/);
    trace.push({ step: "result", token: await launcher.token(), pool: await launcher.pool() });
  });

  it("refunds everyone when the creator never opens the seal", async () => {
    const { launcher } = await newLauncher();
    await (await launcher.connect(alice).contribute({ value: TARGET })).wait();
    await network.provider.send("evm_increaseTime", [3601]);
    await network.provider.send("evm_mine");
    await assert.rejects(open(launcher, creator), /RevealClosed/);
    const before = await ethers.provider.getBalance(alice.address);
    await log("refund after silent creator", launcher.connect(alice).refund());
    assert.ok((await ethers.provider.getBalance(alice.address)) - before > ethers.parseEther("9.9"));
  });

  it("refunds a raise that misses its target, and only then", async () => {
    const { launcher } = await newLauncher();
    await (await launcher.connect(alice).contribute({ value: ethers.parseEther("1") })).wait();
    await assert.rejects(launcher.connect(alice).refund(), /RefundUnavailable/);
    await network.provider.send("evm_increaseTime", [86401]);
    await network.provider.send("evm_mine");
    await assert.rejects(launcher.connect(alice).contribute({ value: 1n }), /SaleClosed/);
    await (await launcher.connect(alice).refund()).wait();
    assert.strictEqual(await launcher.raised(), 0n);
    await assert.rejects(launcher.connect(alice).refund(), /RefundUnavailable/);
  });

  it("only the Portal can create launchers or hand out the reserve", async () => {
    await assert.rejects(factory.newLauncher(outsider.address, "0x"), /NotHub/);
    const { launcher } = await newLauncher();
    await assert.rejects(launcher.initializeDistribution(outsider.address, 1n, "0x", ethers.ZeroHash), /NotHub/);
  });

  after(() => fs.writeFileSync("docs/trace.json", JSON.stringify({ chainId: 97, forkBlock, portal: PORTAL, trace }, null, 1)));
});
