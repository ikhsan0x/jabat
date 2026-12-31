// `Jabat` comes from the script tag before this one.
const isLocal = location.hostname === "localhost";

const jabat = Jabat.createJabat({
  relayUrl: isLocal ? "ws://localhost:8787" : "wss://jabat-relay.kevincode.space",
  metadata: { name: "Jabat without a framework", url: location.origin },
  chains: ["eip155:1", "eip155:10", "eip155:11155111", "eip155:5474"],
  networks: {
    "eip155:1": { rpcUrl: "https://ethereum-rpc.publicnode.com" },
    "eip155:10": { rpcUrl: "https://optimism-rpc.publicnode.com" },
    "eip155:11155111": { rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com" },
    "eip155:5474": { rpcUrl: "https://rpc.kevincode.space" },
  },
  passkeyWallet: { name: "Fingerprint wallet", url: "/passkey.html" },
});

const find = (id) => document.getElementById(id);

jabat.mountButton(find("wallet"));

jabat.subscribe(({ status, address, chainId }) => {
  const isConnected = status === "connected";
  find("state").textContent = isConnected ? `Connected to ${address} on ${chainId}.` : "";
  find("sign").disabled = !isConnected;
  find("receive").disabled = !isConnected;
});

find("receive").addEventListener("click", () => jabat.open("receive"));

find("sign").addEventListener("click", async () => {
  const { session, chainId, address } = jabat.getState();
  const bytes = new TextEncoder().encode("Hello from plain JavaScript");
  const message = `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  find("outcome").textContent = "Waiting for the wallet";
  try {
    const signature = await session.request({
      chainId,
      method: "personal_sign",
      params: [message, address],
    });
    find("outcome").textContent = `Signature: ${signature}`;
  } catch (error) {
    find("outcome").textContent = `Not signed: ${error.message}`;
  }
});
