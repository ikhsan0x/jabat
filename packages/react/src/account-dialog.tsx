import { type RpcError, RpcErrorCode } from "@jabat/core";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import type { Activity } from "./activity.ts";
import { Avatar } from "./avatar.tsx";
import { Dialog } from "./dialog.tsx";
import { Glyph, type GlyphName } from "./glyphs.tsx";
import { explorerLink, type Network, showAddress } from "./networks/network.ts";
import { NetworkTile } from "./networks/network-tile.tsx";
import { Row, SettingsButton, shorten, Tile, useCopy } from "./parts.tsx";
import type { PasskeyWalletPage } from "./passkey-wallet.ts";
import { useJabat, useJabatStore } from "./provider.tsx";
import { QrCode } from "./qr-code.tsx";
import { parseAccount } from "./selection.ts";
import { SendPane, TokenRow } from "./send-pane.tsx";
import { SignInPane } from "./sign-in-pane.tsx";
import { ThemePicker } from "./theme-picker.tsx";
import { TokenTile } from "./tokens/token-tile.tsx";
import type { Token } from "./tokens/tokens.ts";
import type { Balance } from "./use-balance.ts";
import { useName } from "./use-name.ts";
import { useSend } from "./use-send.ts";
import { type TokenBalances, useTokens } from "./use-tokens.ts";
import { useWalletInUse, WaitingPane } from "./wallet-in-use.tsx";

export type AccountView =
  | "account"
  | "networks"
  | "accounts"
  | "receive"
  | "send"
  | "tokens"
  | "activity"
  | "settings"
  | "sign-in";

const TITLES: Readonly<Record<AccountView, string>> = {
  account: "Account",
  networks: "Choose a network",
  accounts: "Choose an account",
  receive: "Receive",
  send: "Send",
  tokens: "Tokens",
  activity: "Activity",
  settings: "Settings",
  "sign-in": "Sign in",
};

interface AccountDialogProps {
  /** Where to start. The first page is only shown behind it if that is where the user came from. */
  readonly start: AccountView;
  readonly balance: Balance;
  readonly onClose: () => void;
}

/** Everything about the connection that the user can see and change. */
export function AccountDialog({ start, balance, onClose }: AccountDialogProps): ReactElement {
  const { passkeyWallet, walletWindow, signInStatus, chainId } = useJabat();
  const { config, networkOf, theme } = useJabatStore();
  const [chosen, setView] = useState(start);
  const tokens = useTokens();
  const send = useSend();
  const network = networkOf(chainId ?? "");
  const canSend =
    config.features?.send !== false &&
    network.rpcUrl !== null &&
    network.chainId.startsWith("eip155:");
  const view = chosen === "send" && !canSend ? "account" : chosen;
  const back = (): void => setView("account");
  const openSend = (token: Token | null): void => {
    send.setToken(token);
    setView("send");
  };
  const isInSend = view === "send" && (send.step.name === "review" || send.step.name === "assets");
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
      onBack={isInSend ? send.edit : view === start ? undefined : back}
      start={
        view === "account" &&
        config.chains.length > 1 && (
          <NetworkButton network={network} onClick={() => setView("networks")} />
        )
      }
      end={
        view === "account" &&
        (passkeyWallet !== null || signInStatus === "signed-in" || theme.choices.length > 0) && (
          <SettingsButton onClick={() => setView("settings")} />
        )
      }
    >
      {isWaiting ? (
        <WaitingPane onOpen={onClose} />
      ) : view === "account" ? (
        <Overview
          balance={balance}
          tokens={tokens}
          onOpen={setView}
          onSend={canSend ? openSend : undefined}
        />
      ) : view === "networks" ? (
        <NetworkList onDone={finish} />
      ) : view === "accounts" ? (
        <AccountList onDone={finish} />
      ) : view === "receive" ? (
        <ReceivePane />
      ) : view === "tokens" ? (
        <div className="jabat-page">
          <TokenList tokens={tokens} onSend={canSend ? openSend : undefined} />
        </div>
      ) : view === "send" ? (
        <SendPane send={send} network={network} balance={balance} tokens={tokens} onDone={finish} />
      ) : view === "sign-in" ? (
        <SignInPane dismissLabel="Not now" onDismiss={finish} />
      ) : view === "settings" ? (
        <Settings onDone={finish} />
      ) : (
        <div className="jabat-page">
          <ActivityList />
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
  readonly tokens: TokenBalances;
  readonly onOpen: (view: AccountView) => void;
  /** Leave it out if nothing can be sent. */
  readonly onSend: ((token: Token | null) => void) | undefined;
}

function Overview({ balance, tokens, onOpen, onSend }: OverviewProps): ReactElement | null {
  const { accounts, chainId, address, signInStatus, disconnect } = useJabat();
  const wallet = useWalletInUse();
  const { config, networkOf } = useJabatStore();
  const name = useName();
  if (!chainId || !address) return null;
  const network = networkOf(chainId);
  const explorerUrl = explorerLink(network, "account", address);
  const addresses = addressesOn(accounts, chainId);
  const shown = showAddress(chainId, address);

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
              aria-label={`${shorten(shown)}. Change account, now ${addresses.indexOf(address) + 1} of ${addresses.length}`}
              title={shown}
              onClick={() => onOpen("accounts")}
            >
              {shorten(shown)}
              <Glyph name="down" />
            </button>
          ) : (
            <p className="jabat-short-address" title={shown}>
              {shorten(shown)}
            </p>
          )}
          <BalanceLine balance={balance} />
        </div>
        <div className="jabat-actions">
          {onSend && <Action glyph="send" label="Send" onClick={() => onSend(null)} />}
          <CopyAction address={shown} />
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
        <TokenSummary tokens={tokens} onClick={() => onOpen("tokens")} />
        <ActivitySummary onClick={() => onOpen("activity")} />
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
  const { chainId } = useJabat();
  const name = useName(address);
  return (
    <Row
      tile={<Avatar address={address} />}
      name={name ?? `Account ${position}`}
      note={shorten(showAddress(chainId, address))}
      isSelected={isSelected}
      {...(isSelected && { glyph: "check" as const })}
      onClick={onClick}
    />
  );
}

function ReceivePane(): ReactElement | null {
  const { chainId, address } = useJabat();
  const { networkOf } = useJabatStore();
  const shown = address && showAddress(chainId, address);
  const { result, copy } = useCopy(shown);
  if (!chainId || !shown) return null;
  const { name, isTestnet } = networkOf(chainId);
  return (
    <div className="jabat-pane jabat-receive">
      <div className="jabat-qr">
        <QrCode value={shown} label="QR code of your address" />
      </div>
      <p className="jabat-address">{shown}</p>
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

interface SummaryProps {
  readonly onClick: () => void;
}

/** One line for all tokens. The list is on a page of its own, because it can be long. */
function TokenSummary({
  tokens: { tokens, usd },
  onClick,
}: SummaryProps & { readonly tokens: TokenBalances }): ReactElement | null {
  const [first] = tokens;
  if (!first) return null;
  const symbols = tokens.slice(0, 2).map(({ token }) => token.symbol);
  const rest = tokens.length - symbols.length;
  return (
    <Row
      tile={<TokenTile token={first.token} />}
      name="Tokens"
      note={symbols.join(", ") + (rest > 0 ? ` and ${rest} more` : "")}
      {...(usd && { action: usd })}
      hasMore
      onClick={onClick}
    />
  );
}

/** One line for the latest transaction. */
function ActivitySummary({ onClick }: SummaryProps): ReactElement | null {
  const [latest] = useJabat().activity;
  if (!latest) return null;
  return (
    <Row
      tile={<Outcome status={latest.status} />}
      name="Activity"
      note={latest.title}
      action={OUTCOMES[latest.status].label}
      hasMore
      onClick={onClick}
    />
  );
}

function Outcome({ status }: Pick<Activity, "status">): ReactElement {
  return (
    <span className={`jabat-outcome jabat-${status}`}>
      <Glyph name={OUTCOMES[status].glyph} />
    </span>
  );
}

interface TokenListProps {
  readonly tokens: TokenBalances;
  readonly onSend: ((token: Token) => void) | undefined;
}

function TokenList({ tokens, onSend }: TokenListProps): ReactElement {
  return (
    <>
      {tokens.tokens.map((item) => (
        <TokenRow
          key={item.token.address}
          item={item}
          onClick={onSend && (() => onSend(item.token))}
        />
      ))}
    </>
  );
}

const OUTCOMES: Readonly<Record<Activity["status"], { label: string; glyph: GlyphName }>> = {
  pending: { label: "Sent", glyph: "clock" },
  confirmed: { label: "Confirmed", glyph: "check" },
  partial: { label: "Partly failed", glyph: "failed" },
  failed: { label: "Failed", glyph: "failed" },
};

function ActivityList(): ReactElement {
  const { activity } = useJabat();
  const { networkOf } = useJabatStore();
  return (
    <ul className="jabat-activity">
      {activity.map(({ id, transactions, chainId, title, time, status }) => {
        const network = networkOf(chainId);
        const hash = transactions.at(-1);
        const url = hash ? explorerLink(network, "transaction", hash) : null;
        const { label } = OUTCOMES[status];
        const content = (
          <>
            <Outcome status={status} />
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
  { page: "backup", name: "Backup", note: "How to get your wallet back" },
  { page: "phrase", name: "Recovery phrase", note: "Twelve words to write down" },
  { page: "passkeys", name: "Passkeys", note: "Add a device, or remove one" },
];

/** What people rarely need. */
function Settings({ onDone }: { readonly onDone: () => void }): ReactElement {
  const { passkeyWallet, signInStatus, openPasskeyWallet, signOut } = useJabat();
  const { config, theme } = useJabatStore();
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
          note={`Leave ${config.metadata.name}, but stay connected`}
          onClick={() => {
            signOut();
            onDone();
          }}
        />
      )}
      {theme.choices.length > 0 && (
        <Group title="Theme">
          <ThemePicker />
        </Group>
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
