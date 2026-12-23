import { type RpcError, RpcErrorCode } from "@jabat/core";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import type { Activity } from "./activity.ts";
import { Avatar } from "./avatar.tsx";
import { Dialog } from "./dialog.tsx";
import { Glyph, type GlyphName } from "./glyphs.tsx";
import { explorerLink, type Network } from "./networks/network.ts";
import { NetworkTile } from "./networks/network-tile.tsx";
import { Row, shorten, Tile, useCopy } from "./parts.tsx";
import type { PasskeyWalletPage } from "./passkey-wallet.ts";
import { useJabat, useJabatStore } from "./provider.tsx";
import { QrCode } from "./qr-code.tsx";
import { parseAccount } from "./selection.ts";
import { SignInPane } from "./sign-in-pane.tsx";
import type { Balance } from "./use-balance.ts";
import { useName } from "./use-name.ts";
import { useWalletInUse, WaitingPane } from "./wallet-in-use.tsx";

export type AccountView =
  "account" | "networks" | "accounts" | "receive" | "activity" | "settings" | "sign-in";

const TITLES: Readonly<Record<AccountView, string>> = {
  account: "Account",
  networks: "Choose a network",
  accounts: "Choose an account",
  receive: "Receive",
  activity: "Activity",
  settings: "Settings",
  "sign-in": "Sign in",
};

/** How many transactions fit on the first page. */
const LATEST = 3;

interface AccountDialogProps {
  /** Where to start. The first page is only shown behind it if that is where the user came from. */
  readonly start: AccountView;
  readonly balance: Balance;
  readonly onClose: () => void;
}

/** Everything about the connection that the user can see and change. */
export function AccountDialog({ start, balance, onClose }: AccountDialogProps): ReactElement {
  const { passkeyWallet, walletWindow, signInStatus, chainId } = useJabat();
  const { config, networkOf } = useJabatStore();
  const [view, setView] = useState(start);
  const back = (): void => setView("account");
  /** Goes back to where the choice was made from. */
  const finish = start === "account" ? back : onClose;
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const isWaiting = passkeyWallet !== null && walletWindow !== "closed" && view === "account";
  const isSignedIn = signInStatus === "signed-in" || signInStatus === "unavailable";

  useEffect(() => {
    if (view === "sign-in" && isSignedIn) finishRef.current();
  }, [view, isSignedIn]);

  return (
    <Dialog
      title={TITLES[view]}
      className="jabat-account"
      onClose={onClose}
      onBack={view === start ? undefined : back}
      start={
        view === "account" &&
        config.chains.length > 1 && (
          <NetworkButton network={networkOf(chainId ?? "")} onClick={() => setView("networks")} />
        )
      }
      end={
        view === "account" &&
        (passkeyWallet !== null || signInStatus === "signed-in") && (
          <button
            type="button"
            className="jabat-icon-button"
            aria-label="Settings"
            onClick={() => setView("settings")}
          >
            <Glyph name="settings" />
          </button>
        )
      }
    >
      {isWaiting ? (
        <WaitingPane onOpen={onClose} />
      ) : view === "account" ? (
        <Overview balance={balance} onOpen={setView} />
      ) : view === "networks" ? (
        <NetworkList onDone={finish} />
      ) : view === "accounts" ? (
        <AccountList onDone={finish} />
      ) : view === "receive" ? (
        <ReceivePane />
      ) : view === "sign-in" ? (
        <SignInPane dismissLabel="Not now" onDismiss={finish} />
      ) : view === "settings" ? (
        <Settings onDone={finish} />
      ) : (
        <div className="jabat-page">
          <ActivityList limit={Number.POSITIVE_INFINITY} />
        </div>
      )}
    </Dialog>
  );
}

interface NetworkButtonProps {
  readonly network: Network;
  readonly onClick: () => void;
}

/** Only the logo, because the name is on the next page and takes much room. */
function NetworkButton({ network, onClick }: NetworkButtonProps): ReactElement {
  return (
    <button
      type="button"
      className="jabat-icon-button jabat-network-button"
      aria-label={`Change network, now ${network.name}`}
      title={network.name}
      onClick={onClick}
    >
      <NetworkTile network={network} />
      <Glyph name="down" />
    </button>
  );
}

interface OverviewProps {
  readonly balance: Balance;
  readonly onOpen: (view: AccountView) => void;
}

function Overview({ balance, onOpen }: OverviewProps): ReactElement | null {
  const { accounts, chainId, address, activity, signInStatus, disconnect } = useJabat();
  const wallet = useWalletInUse();
  const { config, networkOf } = useJabatStore();
  const name = useName();
  if (!chainId || !address) return null;
  const network = networkOf(chainId);
  const explorerUrl = explorerLink(network, "account", address);
  const addresses = addressesOn(accounts, chainId);

  return (
    <>
      <div className="jabat-page">
        <div className="jabat-identity">
          <Avatar address={address} />
          {name && <p className="jabat-account-name">{name}</p>}
          {addresses.length > 1 ? (
            <button
              type="button"
              className="jabat-short-address"
              aria-label={`Change account, now ${addresses.indexOf(address) + 1} of ${addresses.length}`}
              title={address}
              onClick={() => onOpen("accounts")}
            >
              {shorten(address)}
              <Glyph name="down" />
            </button>
          ) : (
            <p className="jabat-short-address" title={address}>
              {shorten(address)}
            </p>
          )}
          <BalanceLine balance={balance} />
        </div>
        <div className="jabat-actions">
          <CopyAction address={address} />
          <Action glyph="receive" label="Receive" onClick={() => onOpen("receive")} />
          {explorerUrl && (
            <a className="jabat-action-tile" href={explorerUrl} target="_blank" rel="noreferrer">
              <Glyph name="external" />
              Explorer
            </a>
          )}
        </div>
        {(signInStatus === "signed-out" || signInStatus === "signing-in") && (
          <Row
            tile={<Tile {...config.metadata} />}
            name="Sign in"
            note="Show that this account is yours"
            hasMore
            onClick={() => onOpen("sign-in")}
          />
        )}
        {activity.length > 0 && (
          <Group title="Activity">
            <ActivityList limit={LATEST} />
            {activity.length > LATEST && (
              <Row
                name="All activity"
                action={String(activity.length)}
                hasMore
                onClick={() => onOpen("activity")}
              />
            )}
          </Group>
        )}
      </div>
      <div className="jabat-footer">
        {wallet.tile}
        <span className="jabat-name">
          {wallet.name}
          <small>{signInStatus === "signed-in" ? "Signed in" : "Connected"}</small>
        </span>
        <button type="button" className="jabat-button jabat-secondary" onClick={disconnect}>
          Disconnect
        </button>
      </div>
    </>
  );
}

function BalanceLine({ balance }: { readonly balance: Balance }): ReactElement | null {
  const { status, text, usd, refresh } = balance;
  switch (status) {
    case "unavailable":
      return null;
    case "loading":
      return (
        <p className="jabat-balance-line" aria-busy="true">
          <span className="jabat-skeleton">Loading the balance</span>
        </p>
      );
    case "failed":
      return (
        <p className="jabat-balance-problem" role="status">
          The balance did not load.{" "}
          <button type="button" className="jabat-link" onClick={refresh}>
            Try again
          </button>
        </p>
      );
    case "ready":
      return (
        <>
          <p className="jabat-balance-line">{text}</p>
          {usd && <p className="jabat-balance-value">{usd}</p>}
        </>
      );
  }
}

interface ActionProps {
  readonly glyph: GlyphName;
  readonly label: string;
  readonly onClick: () => void;
}

function Action({ glyph, label, onClick }: ActionProps): ReactElement {
  return (
    <button type="button" className="jabat-action-tile" onClick={onClick}>
      <Glyph name={glyph} />
      <span aria-live="polite">{label}</span>
    </button>
  );
}

function CopyAction({ address }: { readonly address: string }): ReactElement {
  const { result, copy } = useCopy(address);
  const label = result === "copied" ? "Copied" : result === "failed" ? "Could not copy" : "Copy";
  return <Action glyph={result === "copied" ? "check" : "copy"} label={label} onClick={copy} />;
}

function Group({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section className="jabat-group" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function NetworkList({ onDone }: { readonly onDone: () => void }): ReactElement {
  const { accounts, chainId, wallet, switchChain } = useJabat();
  const { config, networkOf } = useJabatStore();
  const [switching, setSwitching] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const approved = new Set(accounts.map((account) => parseAccount(account).chainId));

  const choose = async (network: Network): Promise<void> => {
    setProblem(null);
    setSwitching(network.chainId);
    try {
      await switchChain(network.chainId);
      onDone();
    } catch (error) {
      const isRefusal = (error as Partial<RpcError> | null)?.code === RpcErrorCode.UserRejected;
      setProblem(
        isRefusal
          ? `You are still on ${networkOf(chainId ?? "").name}, because the switch was declined.`
          : `${wallet?.name ?? "The wallet"} could not switch to ${network.name}.`,
      );
    } finally {
      setSwitching(null);
    }
  };

  const toRow = (network: Network): ReactElement => {
    const isApproved = approved.has(network.chainId);
    const isInUse = network.chainId === chainId;
    return (
      <Row
        key={network.chainId}
        tile={<NetworkTile network={network} />}
        name={network.name}
        {...(!isApproved && { note: "Your wallet did not share it" })}
        {...(switching === network.chainId && { note: `Approve in ${wallet?.name}` })}
        isSelected={isInUse}
        isDisabled={!isApproved || switching !== null}
        isBusy={switching === network.chainId}
        {...(isInUse && { glyph: "check" as const })}
        onClick={() => (isInUse ? onDone() : void choose(network))}
      />
    );
  };

  const networks = config.chains.map(networkOf);
  const main = networks.filter(({ isTestnet }) => !isTestnet);
  const tests = networks.filter(({ isTestnet }) => isTestnet);
  return (
    <div className="jabat-page">
      {problem && (
        <p className="jabat-problem" role="alert">
          {problem}
        </p>
      )}
      {main.map(toRow)}
      {tests.length > 0 && main.length > 0 ? (
        <Group title="Test networks">{tests.map(toRow)}</Group>
      ) : (
        tests.map(toRow)
      )}
    </div>
  );
}

function AccountList({ onDone }: { readonly onDone: () => void }): ReactElement {
  const { accounts, chainId, address, selectAccount } = useJabat();
  return (
    <div className="jabat-page">
      {addressesOn(accounts, chainId).map((candidate, index) => (
        <AccountRow
          key={candidate}
          address={candidate}
          position={index + 1}
          isSelected={candidate === address}
          onClick={() => {
            selectAccount(candidate);
            onDone();
          }}
        />
      ))}
    </div>
  );
}

interface AccountRowProps {
  readonly address: string;
  readonly position: number;
  readonly isSelected: boolean;
  readonly onClick: () => void;
}

function AccountRow({ address, position, isSelected, onClick }: AccountRowProps): ReactElement {
  const name = useName(address);
  return (
    <Row
      tile={<Avatar address={address} />}
      name={name ?? `Account ${position}`}
      note={shorten(address)}
      isSelected={isSelected}
      {...(isSelected && { glyph: "check" as const })}
      onClick={onClick}
    />
  );
}

function ReceivePane(): ReactElement | null {
  const { chainId, address } = useJabat();
  const { networkOf } = useJabatStore();
  const { result, copy } = useCopy(address);
  if (!chainId || !address) return null;
  const { name, isTestnet } = networkOf(chainId);
  return (
    <div className="jabat-pane jabat-receive">
      <div className="jabat-qr">
        <QrCode value={address} label="QR code of your address" />
      </div>
      <p className="jabat-address">{address}</p>
      <p className="jabat-hint">
        {isTestnet
          ? `This is on ${name}, a test network. Never send real funds here.`
          : `Send only what is on ${name} to this address, or it can be lost.`}
      </p>
      <button type="button" className="jabat-button" onClick={copy}>
        <Glyph name={result === "copied" ? "check" : "copy"} />
        <span aria-live="polite">
          {result === "copied" ? "Copied" : result === "failed" ? "Could not copy" : "Copy address"}
        </span>
      </button>
    </div>
  );
}

const OUTCOMES: Readonly<Record<Activity["status"], { label: string; glyph: GlyphName }>> = {
  pending: { label: "Sent", glyph: "clock" },
  confirmed: { label: "Confirmed", glyph: "check" },
  failed: { label: "Failed", glyph: "failed" },
};

function ActivityList({ limit }: { readonly limit: number }): ReactElement {
  const { activity } = useJabat();
  const { networkOf } = useJabatStore();
  return (
    <ul className="jabat-activity">
      {activity.slice(0, limit).map(({ id, chainId, title, time, status }) => {
        const network = networkOf(chainId);
        const url = explorerLink(network, "transaction", id);
        const { label, glyph } = OUTCOMES[status];
        const content = (
          <>
            <span className={`jabat-outcome jabat-${status}`}>
              <Glyph name={glyph} />
            </span>
            <span className="jabat-name">
              {title}
              <small>
                {network.name}, {timeSince(time)}
              </small>
            </span>
            <span className="jabat-action">{label}</span>
            {url && <Glyph name="external" />}
          </>
        );
        return (
          <li key={id}>
            {url ? (
              <a className="jabat-row" href={url} target="_blank" rel="noreferrer">
                {content}
              </a>
            ) : (
              <span className="jabat-row">{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const PAGES: readonly { page: PasskeyWalletPage; name: string; note: string }[] = [
  { page: "backup", name: "Backup", note: "Keep a copy in your cloud" },
  { page: "phrase", name: "Recovery phrase", note: "Twelve words to write down" },
  { page: "passkeys", name: "Passkeys", note: "Add a device, or remove one" },
];

/** What people rarely need. */
function Settings({ onDone }: { readonly onDone: () => void }): ReactElement {
  const { passkeyWallet, signInStatus, openPasskeyWallet, signOut } = useJabat();
  const { metadata } = useJabatStore().config;
  return (
    <div className="jabat-page">
      {/* The wallet does all of it, so the app never sees a key. */}
      {passkeyWallet &&
        PAGES.map(({ page, name, note }) => (
          <Row key={page} name={name} note={note} hasMore onClick={() => openPasskeyWallet(page)} />
        ))}
      {signInStatus === "signed-in" && (
        <Row
          name="Sign out"
          note={`Leave ${metadata.name}, but stay connected`}
          onClick={() => {
            signOut();
            onDone();
          }}
        />
      )}
    </div>
  );
}

function addressesOn(accounts: readonly string[], chainId: string | null): readonly string[] {
  return accounts
    .map(parseAccount)
    .filter((account) => account.chainId === chainId)
    .map(({ address }) => address);
}

function timeSince(time: number): string {
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const minutes = Math.round((time - Date.now()) / 60_000);
  if (minutes > -1) return "just now";
  if (minutes > -60) return format.format(minutes, "minute");
  if (minutes > -24 * 60) return format.format(Math.round(minutes / 60), "hour");
  return format.format(Math.round(minutes / 60 / 24), "day");
}
