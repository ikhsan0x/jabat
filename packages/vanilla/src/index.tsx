import type { ReactElement } from "react";
import { useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
// The same components as in `@jabat/react`. The build replaces React with Preact, which is a tenth of
// its size, so that both packages look and behave the same.
import { AccountDialog, type AccountView } from "../../react/src/account-dialog.tsx";
import { ConnectButton, type ConnectButtonProps } from "../../react/src/connect-button.tsx";
import { ConnectModal } from "../../react/src/connect-modal.tsx";
import { StoreProvider, useJabat, useJabatStore } from "../../react/src/provider.tsx";
import {
  type JabatConfig,
  type JabatState,
  JabatStore,
  mustSignIn,
} from "../../react/src/store.ts";
import { useBalance } from "../../react/src/use-balance.ts";
import { applyStyles } from "./apply-styles.ts";

export type { Call } from "@jabat/core";
export type { Activity } from "../../react/src/activity.ts";
export type { Network, NetworkConfig } from "../../react/src/networks/network.ts";
export type { PasskeyWallet, PasskeyWalletPage } from "../../react/src/passkey-wallet.ts";
export type { SignInConfig, SignInStatus } from "../../react/src/sign-in.ts";
export type { SessionStorage } from "../../react/src/storage.ts";
export type { ConnectionState, WalletWindow } from "../../react/src/store.ts";
export type { Theme, ThemeConfig } from "../../react/src/theme.ts";
export type { TokenConfig } from "../../react/src/tokens/tokens.ts";
export type { AccountView, ConnectButtonProps, JabatConfig, JabatState };

/** The connection of a page to a wallet, with a button and a modal to control it. */
export interface Jabat
  extends Pick<
    JabatStore,
    | "connect"
    | "cancel"
    | "disconnect"
    | "switchChain"
    | "selectAccount"
    | "openPasskeyWallet"
    | "signIn"
    | "signOut"
    | "sendCalls"
  > {
  /** Returns the connection as it is now. The object is another one whenever something changed. */
  getState(): JabatState;
  /** Calls the listener now, and whenever something changes. Returns a function that stops it. */
  subscribe(listener: (state: JabatState) => void): () => void;
  /**
   * Puts the connect button into an element. Once connected, it shows the network and the account.
   *
   * Returns a function that removes it.
   */
  mountButton(element: Element, options?: ConnectButtonProps): () => void;
  /** Opens the modal to connect, or a page of the account window if a wallet is connected. */
  open(page?: AccountView): void;
  close(): void;
  /** Removes everything from the page. The session goes on, and comes back with the next visit. */
  destroy(): void;
}

/**
 * Restores the last connection and looks for wallets. Call it once, when the page has loaded.
 *
 * On a server, it does nothing but return the state without a connection.
 */
export function createJabat(config: JabatConfig): Jabat {
  const store = new JabatStore(config);
  const buttons = new Set<Root>();
  let dialog: { readonly root: Root; readonly element: Element } | null = null;

  const show = (root: Root, content: ReactElement): void => {
    applyStyles();
    root.render(<StoreProvider store={store}>{content}</StoreProvider>);
  };

  const close = (): void => {
    dialog?.root.unmount();
    dialog?.element.remove();
    dialog = null;
  };

  const open = (page: AccountView = "account"): void => {
    close();
    const element = document.body.appendChild(document.createElement("div"));
    dialog = { root: createRoot(element), element };
    const state = store.getSnapshot();
    const isIn = state.status === "connected" && !mustSignIn(state, config);
    show(
      dialog.root,
      isIn ? <AccountWindow page={page} onClose={close} /> : <ConnectModal open onClose={close} />,
    );
  };

  const stop = typeof window === "undefined" ? () => {} : store.start();
  const stopWatching = store.subscribe(() => {
    // The passkey wallet needs a click to open. The button asks for one, if there is a button.
    const isBlocked = store.getSnapshot().walletWindow === "blocked";
    const isConnected = store.getSnapshot().status === "connected";
    if (isBlocked && isConnected && buttons.size === 0 && !dialog) open();
  });

  const { connect, cancel, disconnect, switchChain, selectAccount, openPasskeyWallet } = store;
  const { signIn, signOut, sendCalls } = store;
  return {
    connect,
    cancel,
    disconnect,
    switchChain,
    selectAccount,
    openPasskeyWallet,
    signIn,
    signOut,
    sendCalls,
    getState: store.getSnapshot,
    subscribe: (listener) => {
      const notify = (): void => listener(store.getSnapshot());
      notify();
      return store.subscribe(notify);
    },
    mountButton: (element, options) => {
      const root = createRoot(element);
      buttons.add(root);
      show(root, <ConnectButton {...options} />);
      return () => {
        if (buttons.delete(root)) root.unmount();
      };
    },
    open,
    close,
    destroy: () => {
      close();
      for (const root of buttons) root.unmount();
      buttons.clear();
      stopWatching();
      stop();
    },
  };
}

interface AccountWindowProps {
  readonly page: AccountView;
  readonly onClose: () => void;
}

function AccountWindow({ page, onClose }: AccountWindowProps): ReactElement | null {
  const state = useJabat();
  const { config } = useJabatStore();
  const balance = useBalance();
  const isIn = state.status === "connected" && !mustSignIn(state, config);

  useEffect(() => {
    if (!isIn) onClose();
  }, [isIn, onClose]);

  return isIn ? <AccountDialog start={page} balance={balance} onClose={onClose} /> : null;
}
