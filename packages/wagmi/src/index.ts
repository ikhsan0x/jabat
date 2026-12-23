import {
  type AppMetadata,
  type AppSession,
  type ConnectTransport,
  createEthereumProvider,
  createPairing,
  type EthereumProvider,
  type EthereumProviderOptions,
  JabatError,
  type Pairing,
  resumeAppSession,
} from "@jabat/core";
import {
  ChainNotConfiguredError,
  type CreateConnectorFn,
  createConnector,
  ProviderNotFoundError,
} from "@wagmi/core";
import {
  type Address,
  createClient,
  getAddress,
  SwitchChainError,
  UserRejectedRequestError,
} from "viem";

export interface JabatParameters {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** How long the wallet has to approve. Defaults to five minutes. */
  readonly timeoutMs?: number;
  /** Replaces the WebSocket connection to the relay, for example in tests. */
  readonly connectTransport?: ConnectTransport;
}

export type JabatConnectorProperties = {
  /** Gives up on a pairing that is waiting, for example when the user closes the QR code. */
  cancelPairing(): void;
};

export type JabatStorageItem = {
  /** The saved session. It contains the key of the session. */
  "jabat.session": string;
};

/**
 * Connects wagmi to wallets that support Jabat.
 *
 * While `connect` waits for the user, the connector emits a `message` of the type `display_uri`.
 * Show its `data` as a QR code or open it as a link.
 */
export function jabat(
  parameters: JabatParameters,
): CreateConnectorFn<EthereumProvider | undefined, JabatConnectorProperties, JabatStorageItem> {
  const { connectTransport } = parameters;
  const transportOption = connectTransport && { connectTransport };

  let pairing: Pairing | undefined;
  let session: AppSession | undefined;
  let provider: EthereumProvider | undefined;

  return createConnector<EthereumProvider | undefined, JabatConnectorProperties, JabatStorageItem>(
    (config) => {
      const chains = config.chains.map(({ id }) => `eip155:${id}`);

      /** wagmi asks the connector for the receipts of a batch, which the wallet does not have. */
      const read: NonNullable<EthereumProviderOptions["read"]> = async (chainId, request) => {
        const chain = config.chains.find(({ id }) => id === chainId);
        const transport = config.transports?.[chainId];
        if (!chain || !transport) throw new ChainNotConfiguredError();
        return createClient({ chain, transport }).request(request as never);
      };

      const adopt = (
        connector: Pick<
          ReturnType<CreateConnectorFn>,
          "onAccountsChanged" | "onChainChanged" | "onDisconnect"
        >,
        adopted: AppSession,
        chainId?: number,
      ): EthereumProvider => {
        session = adopted;
        provider = createEthereumProvider(adopted, {
          ...(chainId !== undefined && { chainId }),
          ...(config.transports && { read }),
        });
        provider.on("accountsChanged", (accounts) => connector.onAccountsChanged([...accounts]));
        provider.on("chainChanged", (id) => connector.onChainChanged(id));
        provider.on("disconnect", () => connector.onDisconnect());
        return provider;
      };

      const forget = async (): Promise<void> => {
        session = undefined;
        provider = undefined;
        await config.storage?.removeItem("jabat.session");
      };

      const restore = async (
        connector: Parameters<typeof adopt>[0],
        chainId?: number,
      ): Promise<EthereumProvider | undefined> => {
        if (provider) return provider;
        const saved = await config.storage?.getItem("jabat.session");
        // Another call may have been faster.
        if (provider || !saved) return provider;
        try {
          const resumed = resumeAppSession(saved, transportOption);
          // wagmi would show a chain that the app does not know.
          if (
            resumed.accounts.some((account) => chains.some((id) => account.startsWith(`${id}:`)))
          ) {
            return adopt(connector, resumed, chainId);
          }
          resumed.close();
        } catch {
          // It has expired, or something else wrote to the storage.
        }
        await forget();
        return undefined;
      };

      const pair = async (
        connector: Parameters<typeof adopt>[0],
        chainId?: number,
      ): Promise<EthereumProvider> => {
        pairing?.cancel();
        const { relayUrl, metadata, timeoutMs } = parameters;
        const current = await createPairing({
          relayUrl,
          metadata,
          chains,
          ...(timeoutMs !== undefined && { timeoutMs }),
          ...transportOption,
        });
        pairing = current;
        config.emitter.emit("message", { type: "display_uri", data: current.uri });
        try {
          const approved = await current.approval;
          await config.storage?.setItem("jabat.session", approved.save());
          return adopt(connector, approved, chainId);
        } catch (error) {
          const isRefusal =
            error instanceof JabatError &&
            (error.code === "rejected" || error.code === "cancelled");
          throw isRefusal ? new UserRejectedRequestError(error) : error;
        } finally {
          if (pairing === current) pairing = undefined;
        }
      };

      return {
        id: "jabat",
        name: "Jabat",
        type: "jabat",

        async connect({ chainId, isReconnecting, withCapabilities } = {}) {
          const current =
            (await restore(this, chainId)) ??
            (isReconnecting ? undefined : await pair(this, chainId));
          if (!current) throw new ProviderNotFoundError();
          const accounts = await this.getAccounts();
          return {
            accounts: (withCapabilities
              ? accounts.map((address) => ({ address, capabilities: {} }))
              : accounts) as never,
            chainId: await this.getChainId(),
          };
        },

        async disconnect() {
          pairing?.cancel();
          const ending = session;
          await forget();
          await ending?.disconnect();
        },

        async getAccounts() {
          const accounts = (await provider?.request({ method: "eth_accounts" })) ?? [];
          return (accounts as string[]).map((address): Address => getAddress(address));
        },

        async getChainId() {
          if (!provider) throw new ProviderNotFoundError();
          return Number(await provider.request({ method: "eth_chainId" }));
        },

        async getProvider({ chainId } = {}) {
          return restore(this, chainId);
        },

        async isAuthorized() {
          return (await restore(this)) !== undefined;
        },

        async switchChain({ chainId }) {
          const chain = config.chains.find(({ id }) => id === chainId);
          if (!chain) throw new SwitchChainError(new ChainNotConfiguredError());
          if (!provider) throw new ProviderNotFoundError();
          try {
            await provider.request({
              method: "wallet_switchEthereumChain",
              params: [{ chainId: `0x${chainId.toString(16)}` }],
            });
          } catch (error) {
            throw new SwitchChainError(error as Error);
          }
          return chain;
        },

        onAccountsChanged(accounts) {
          if (accounts.length === 0) this.onDisconnect();
          else {
            config.emitter.emit("change", {
              accounts: accounts.map((address): Address => getAddress(address)),
            });
          }
        },

        onChainChanged(chainId) {
          config.emitter.emit("change", { chainId: Number(chainId) });
        },

        onDisconnect() {
          void forget();
          config.emitter.emit("disconnect");
        },

        cancelPairing() {
          pairing?.cancel();
        },
      };
    },
  );
}
