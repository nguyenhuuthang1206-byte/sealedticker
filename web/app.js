import { AbiCoder, keccak256, randomBytes, hexlify, getAddress, Interface } from "ethers";

const $ = (id) => document.getElementById(id);
const CHAIN = 97;
const sealOf = (o) => keccak256(AbiCoder.defaultAbiCoder().encode(
  ["uint256", "address", "string", "string", "string", "bytes32"],
  [o.chainId, getAddress(o.creator), o.name, o.symbol, o.meta, o.blind]));
const show = (el, cls, text) => { el.className = cls; el.textContent = text; };

$("make").addEventListener("submit", (e) => {
  e.preventDefault();
  try {
    const o = { chainId: CHAIN, creator: $("creator").value.trim(), name: $("name").value, symbol: $("symbol").value, meta: $("meta").value, blind: hexlify(randomBytes(32)) };
    const seal = sealOf(o);
    show($("sealOut"), "", `Seal (publish this): ${seal}`);
    $("vseal").value = seal;
    $("vfile").value = JSON.stringify(o, null, 2);
  } catch { show($("sealOut"), "bad", "That creator address is not valid."); }
});

$("verify").addEventListener("submit", (e) => {
  e.preventDefault();
  try {
    const o = JSON.parse($("vfile").value);
    const ok = sealOf(o) === $("vseal").value.trim().toLowerCase();
    show($("vOut"), ok ? "ok" : "bad", ok ? `MATCH: this seal opens to ${o.name} (${o.symbol}).` : "NO MATCH: this file is not what was sealed.");
  } catch { show($("vOut"), "bad", "The opening file is not valid."); }
});

fetch("trace.json").then((r) => r.json()).then(({ forkBlock, portal, trace }) => {
  $("meta-run").textContent = `Forked at BSC testnet block ${forkBlock}, Portal ${portal}.`;
  const seen = new Set();
  for (const t of trace) {
    if (!t.gas || seen.has(t.step)) continue;
    seen.add(t.step);
    const row = $("trace").insertRow();
    row.insertCell().textContent = t.step;
    const g = row.insertCell(); g.className = "num"; g.textContent = t.gas.toLocaleString("en-US");
  }
  const r = trace.find((t) => t.token);
  if (r) { const row = $("trace").insertRow(); const c = row.insertCell(); c.colSpan = 2; c.textContent = `Token ${r.token} · pool ${r.pool}`; c.style.overflowWrap = "anywhere"; }
});

const portal = new Interface(["function version() view returns (string)"]);
fetch("https://bsc-testnet-rpc.publicnode.com", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x000042108465206185A077Edc3F3fd2b49060000", data: portal.encodeFunctionData("version") }, "latest"] }) })
  .then((r) => r.json())
  .then((j) => { $("live").textContent = `Live read just now: Flap Pool Launch Portal ${portal.decodeFunctionResult("version", j.result)[0]} on BSC testnet.`; })
  .catch(() => { $("live").textContent = "The public BSC testnet RPC did not answer."; });
