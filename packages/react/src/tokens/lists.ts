// Written by scripts/update-tokens.ts.
/** Loads the list of a network, by CAIP-2 id. */
export const lists: Readonly<Record<string, () => Promise<{ readonly default: unknown }>>> = {
  "eip155:1": () => import("./lists/eip155-1.json", { with: { type: "json" } }),
  "eip155:10": () => import("./lists/eip155-10.json", { with: { type: "json" } }),
  "eip155:56": () => import("./lists/eip155-56.json", { with: { type: "json" } }),
  "eip155:100": () => import("./lists/eip155-100.json", { with: { type: "json" } }),
  "eip155:130": () => import("./lists/eip155-130.json", { with: { type: "json" } }),
  "eip155:137": () => import("./lists/eip155-137.json", { with: { type: "json" } }),
  "eip155:324": () => import("./lists/eip155-324.json", { with: { type: "json" } }),
  "eip155:480": () => import("./lists/eip155-480.json", { with: { type: "json" } }),
  "eip155:5000": () => import("./lists/eip155-5000.json", { with: { type: "json" } }),
  "eip155:8453": () => import("./lists/eip155-8453.json", { with: { type: "json" } }),
  "eip155:42161": () => import("./lists/eip155-42161.json", { with: { type: "json" } }),
  "eip155:42220": () => import("./lists/eip155-42220.json", { with: { type: "json" } }),
  "eip155:43114": () => import("./lists/eip155-43114.json", { with: { type: "json" } }),
  "eip155:57073": () => import("./lists/eip155-57073.json", { with: { type: "json" } }),
  "eip155:59144": () => import("./lists/eip155-59144.json", { with: { type: "json" } }),
  "eip155:534352": () => import("./lists/eip155-534352.json", { with: { type: "json" } }),
  "eip155:11155111": () => import("./lists/eip155-11155111.json", { with: { type: "json" } }),
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": () =>
    import("./lists/solana-5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp.json", { with: { type: "json" } }),
};
