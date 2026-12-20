require("@nomicfoundation/hardhat-ethers");
module.exports = {
  solidity: { version: "0.8.26", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  paths: { sources: "./src" },
  networks: {
    hardhat: {
      chainId: 97,
      forking: { url: process.env.BSC_TESTNET_RPC_URL || "https://bsc-testnet-rpc.publicnode.com" },
      chains: { 97: { hardforkHistory: { cancun: 0 } } },
    },
  },
};
