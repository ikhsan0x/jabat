import { type CloudBackup, googleDrive, mergeVaults, parseVault, type Vault } from "@jabat/passkey";

const KEY = "jabat-demo-cloud";

/** Stands in for a cloud account, so that the demo works without a client id of Google. */
const demoCloud: CloudBackup = {
  name: "Demo cloud",
  connect: async () => {},
  load: async () => Object.values(readAll()).map(parseVault),
  save: async (vault) => {
    const all = readAll();
    const stored = all[vault.id];
    const merged = stored ? mergeVaults(parseVault(stored), vault) : vault;
    localStorage.setItem(KEY, JSON.stringify({ ...all, [vault.id]: JSON.stringify(merged) }));
    return merged;
  },
};

function readAll(): Readonly<Record<Vault["id"], string>> {
  return JSON.parse(localStorage.getItem(KEY) ?? "{}");
}

const clientId: string | undefined = import.meta.env.VITE_GOOGLE_CLIENT_ID;

export const isDemoCloud: boolean = !clientId;
export const cloud: CloudBackup = clientId ? googleDrive({ clientId }) : demoCloud;
