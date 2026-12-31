import { KISINODE_CHAIN_ID } from "@jabat/core";
import { type ReactElement, useEffect, useId, useRef } from "react";
import { formatDollars } from "./networks/ethereum.ts";
import { explorerLink, formatAmount, type Network, showAddress } from "./networks/network.ts";
import { NetworkTile } from "./networks/network-tile.tsx";
import { Pane, Row, Tile } from "./parts.tsx";
import { useJabat, useJabatStore } from "./provider.tsx";
import { TokenTile } from "./tokens/token-tile.tsx";
import type { Token } from "./tokens/tokens.ts";
import { type Asset, parseAmount, type Transfer } from "./transfer.ts";
import type { Balance } from "./use-balance.ts";
import { usePrice } from "./use-price.ts";
import type { Send } from "./use-send.ts";
import type { TokenBalances } from "./use-tokens.ts";
import { useWalletInUse, WaitingPane } from "./wallet-in-use.tsx";

/** More digits than elsewhere, because here it is about the exact amount. */
const DIGITS = 6;

interface SendPaneProps {
  readonly send: Send;
  readonly network: Network;
  readonly balance: Balance;
  readonly tokens: TokenBalances;
  readonly onDone: () => void;
}

/** Lets the user send something, without any code of the app. */
export function SendPane(props: SendPaneProps): ReactElement {
  const { send, network, onDone } = props;
  const { step } = send;
  switch (step.name) {
    case "form":
      return <Form {...props} />;
    case "assets":
      return <AssetList {...props} />;
    case "review":
      return <Review {...props} transfer={step.transfer} />;
    case "waiting":
      return <Waiting transfer={step.transfer} />;
    case "sent":
      return <Sent network={network} transfer={step.transfer} id={step.id} onDone={onDone} />;
  }
}

function toAsset(token: Token | null, { symbol, decimals }: Network): Asset {
  return token
    ? { token, symbol: token.symbol, decimals: token.decimals }
    : { token, symbol, decimals };
}

function feedOf(token: Token | null, network: Network): string | null {
  if (network.isTestnet) return null;
  return token ? (token.usdFeed ?? null) : network.usdFeed;
}

function Form({ send, network, balance, tokens }: SendPaneProps): ReactElement {
  const { token, recipient, amount, isMax, isChecking, problem } = send;
  const asset = toAsset(token, network);
  const held = tokens.tokens.find((item) => item.token.address === token?.address);
  const available = token ? (held?.value ?? 0n) : balance.value;
  const worth = useWorth(amount, asset, feedOf(token, network));
  const [recipientId, amountId, problemId] = [useId(), useId(), useId()];
  const recipientRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const hasChoice = tokens.tokens.length > 0;

  useEffect(() => {
    if (problem?.field === "recipient") recipientRef.current?.focus();
    if (problem?.field === "amount") amountRef.current?.focus();
  }, [problem]);

  return (
    <form
      className="jabat-page jabat-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send.review(asset);
      }}
    >
      <Row
        tile={token ? <TokenTile token={token} /> : <NetworkTile network={network} />}
        name={asset.symbol || network.name}
        note={
          available === null
            ? `On ${network.name}`
            : `You have ${formatAmount(available, asset.decimals, DIGITS)}`
        }
        hasMore={hasChoice}
        isDisabled={!hasChoice}
        {...(hasChoice && { action: "Change" })}
        onClick={send.chooseAsset}
      />
      <label className="jabat-field" htmlFor={recipientId}>
        To
        <input
          ref={recipientRef}
          id={recipientId}
          value={recipient}
          placeholder={`Address or name.${network.chainId === KISINODE_CHAIN_ID ? "kisi" : "eth"}`}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={problem?.field === "recipient"}
          aria-describedby={problemId}
          onChange={(event) => send.setRecipient(event.target.value)}
        />
      </label>
      <label className="jabat-field" htmlFor={amountId}>
        Amount
        <span className="jabat-input-row">
          <input
            ref={amountRef}
            id={amountId}
            value={amount}
            placeholder="0"
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={problem?.field === "amount"}
            aria-describedby={problemId}
            onChange={(event) => send.setAmount(event.target.value)}
          />
          {available !== null && available > 0n && (
            <button
              type="button"
              className="jabat-link"
              aria-pressed={isMax}
              onClick={() => send.setMax(available, asset)}
            >
              Max
            </button>
          )}
        </span>
      </label>
      <p className="jabat-form-hint">
        {isMax && !token ? "Less the fee, which you see next." : (worth ?? " ")}
      </p>
      <p id={problemId} role="alert" className={problem ? "jabat-problem" : undefined}>
        {problem?.message}
      </p>
      <button type="submit" className="jabat-button" disabled={isChecking} aria-busy={isChecking}>
        {isChecking ? "Checking" : "Continue"}
      </button>
    </form>
  );
}

/** Returns what the typed amount is worth, as far as it is one. */
function useWorth(amount: string, asset: Asset, feed: string | null): string | null {
  const price = usePrice(feed);
  if (!price || !amount) return null;
  try {
    return `About ${formatDollars(parseAmount(amount, asset), asset.decimals, price)}`;
  } catch {
    return null;
  }
}

function AssetList({ send, network, balance, tokens }: SendPaneProps): ReactElement {
  return (
    <div className="jabat-page">
      <Row
        tile={<NetworkTile network={network} />}
        name={network.symbol || network.name}
        note={network.name}
        {...(balance.value !== null && {
          action: formatAmount(balance.value, network.decimals),
          ...(balance.usd && { detail: balance.usd }),
        })}
        isSelected={send.token === null}
        onClick={() => send.setToken(null)}
      />
      {tokens.tokens.map((item) => (
        <TokenRow
          key={item.token.address}
          item={item}
          isSelected={send.token?.address === item.token.address}
          onClick={() => send.setToken(item.token)}
        />
      ))}
    </div>
  );
}

interface TokenRowProps {
  readonly item: TokenBalances["tokens"][number];
  readonly isSelected?: boolean;
  /** Leave it out if there is nothing to do with the token. */
  readonly onClick?: (() => void) | undefined;
}

export function TokenRow({ item, isSelected, onClick }: TokenRowProps): ReactElement {
  const { token, value, usd } = item;
  return (
    <Row
      tile={<TokenTile token={token} />}
      name={token.symbol}
      note={token.name}
      action={formatAmount(value, token.decimals)}
      {...(usd && { detail: usd })}
      {...(isSelected !== undefined && { isSelected })}
      onClick={onClick}
    />
  );
}

interface ReviewProps extends SendPaneProps {
  readonly transfer: Transfer;
}

function Review({ send, network, transfer }: ReviewProps): ReactElement {
  const { asset, amount, to, name, fee, warnings } = transfer;
  const price = usePrice(feedOf(asset.token, network));
  const feePrice = usePrice(feedOf(null, network));
  const { problem, isMax, isChecking } = send;
  // How much is left for the fee may be the problem, so everything has to be worked out anew.
  const isOutdated = problem !== null && isMax;
  return (
    <div className="jabat-page jabat-form">
      <dl className="jabat-facts">
        <dt>You send</dt>
        <dd>
          <strong>
            {formatAmount(amount, asset.decimals, asset.decimals)} {asset.symbol}
          </strong>
          {price && <small>{formatDollars(amount, asset.decimals, price)}</small>}
        </dd>
        <dt>To</dt>
        <dd>
          {name && <strong>{name}</strong>}
          <span className="jabat-address">{showAddress(network.chainId, to)}</span>
        </dd>
        <dt>Network</dt>
        <dd>{network.name}</dd>
        <dt>Fee, about</dt>
        <dd>
          {formatAmount(fee, network.decimals, DIGITS)} {network.symbol}
          {feePrice && <small>{formatDollars(fee, network.decimals, feePrice)}</small>}
        </dd>
      </dl>
      {warnings.map((warning) => (
        <p key={warning} className="jabat-warning">
          {warning}
        </p>
      ))}
      {problem && (
        <p role="alert" className="jabat-problem">
          {problem.message}
        </p>
      )}
      <button
        type="button"
        className="jabat-button"
        disabled={isChecking}
        aria-busy={isChecking}
        onClick={() => void (isOutdated ? send.review(asset) : send.confirm(transfer))}
      >
        {isChecking ? "Checking" : isOutdated ? "Check again" : problem ? "Try again" : "Send"}
      </button>
    </div>
  );
}

function describe({ chainId, amount, asset, to, name }: Transfer): string {
  const address = showAddress(chainId, to);
  const recipient = name ?? `${address.slice(0, 8)}…${address.slice(-6)}`;
  return `${formatAmount(amount, asset.decimals, DIGITS)} ${asset.symbol} to ${recipient}`;
}

function Waiting({ transfer }: { readonly transfer: Transfer }): ReactElement {
  const { walletWindow } = useJabat();
  const { metadata } = useJabatStore().config;
  const { name, tile } = useWalletInUse();
  if (walletWindow === "blocked") return <WaitingPane />;
  return (
    <Pane
      title="Approve in your wallet"
      text={`${name} asks whether to send ${describe(transfer)}.`}
      picture={
        <div className="jabat-handshake">
          <Tile {...metadata} />
          {tile}
        </div>
      }
    />
  );
}

interface SentProps {
  readonly network: Network;
  readonly transfer: Transfer;
  readonly id: string;
  readonly onDone: () => void;
}

function Sent({ network, transfer, id, onDone }: SentProps): ReactElement {
  const url = explorerLink(network, "transaction", id);
  const { token } = transfer.asset;
  return (
    <Pane
      title="On its way"
      text={`You sent ${describe(transfer)}. Your account shows when it has arrived.`}
      picture={token ? <TokenTile token={token} /> : <NetworkTile network={network} />}
    >
      <button type="button" className="jabat-button" onClick={onDone}>
        Done
      </button>
      {url && (
        <a className="jabat-button jabat-secondary" href={url} target="_blank" rel="noreferrer">
          Explorer
        </a>
      )}
    </Pane>
  );
}
