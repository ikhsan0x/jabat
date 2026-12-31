import { JabatError, RpcError, RpcErrorCode } from "@jabat/core";
import type { ReactElement } from "react";
import { Dialog } from "./dialog.tsx";
import { Pane, Tile } from "./parts.tsx";
import { useJabat, useJabatStore } from "./provider.tsx";
import { useWalletInUse, WaitingPane } from "./wallet-in-use.tsx";

/** Asks the user to sign in, once a wallet is connected. */
export function SignInDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const { config } = useJabatStore();
  const { disconnect } = useJabat();
  const isRequired = config.signIn?.isRequired !== false;
  const dismiss = (): void => {
    onClose();
    if (isRequired) disconnect();
  };
  return (
    <Dialog title="Sign in" className="jabat-account" onClose={dismiss}>
      <SignInPane dismissLabel={isRequired ? "Disconnect" : "Not now"} onDismiss={dismiss} />
    </Dialog>
  );
}

interface SignInPaneProps {
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
}

export function SignInPane({ dismissLabel, onDismiss }: SignInPaneProps): ReactElement {
  const { signInStatus, signInError, walletWindow, signIn } = useJabat();
  const { metadata } = useJabatStore().config;
  const { name, tile } = useWalletInUse();
  const dismissButton = (
    <button type="button" className="jabat-button jabat-secondary" onClick={onDismiss}>
      {dismissLabel}
    </button>
  );

  if (signInStatus === "signing-in" && walletWindow === "blocked") return <WaitingPane />;
  if (signInStatus === "signing-in") {
    return (
      <Pane
        title="Sign in your wallet"
        text="It shows a message that names this website. Approve it to continue."
        picture={
          <div className="jabat-handshake">
            <Tile {...metadata} />
            {tile}
          </div>
        }
      >
        {dismissButton}
      </Pane>
    );
  }
  if (signInStatus === "checking" || signInStatus === "signed-in") {
    return (
      <Pane
        title="Signing you in"
        text={`${metadata.name} checks your signature.`}
        picture={<Tile {...metadata} />}
      />
    );
  }
  return (
    <Pane
      title={signInError ? "Not signed in" : `Sign in to ${metadata.name}`}
      text={
        signInError
          ? describeError(signInError, name, metadata.name)
          : "Sign a message to show that this account is yours. It is free, and moves no money."
      }
      picture={signInError ? tile : <Tile {...metadata} />}
      isAlert={signInError !== null}
    >
      <button type="button" className="jabat-button" onClick={() => void signIn()}>
        {signInError ? "Try again" : "Sign in"}
      </button>
      {dismissButton}
    </Pane>
  );
}

function describeError(error: Error, wallet: string, app: string): string {
  if (error instanceof RpcError) {
    return error.code === RpcErrorCode.UserRejected
      ? "The message was declined in your wallet."
      : `${wallet} could not sign the message.`;
  }
  if (error instanceof JabatError && error.code === "blocked") {
    return `Your browser blocked the window of ${wallet}. Try again.`;
  }
  if (error instanceof JabatError && error.code === "timeout") {
    return "The request expired before your wallet answered.";
  }
  return `${app} could not check your signature. Try again in a moment.`;
}
