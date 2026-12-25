import { toRecoveryPhrase } from "@jabat/passkey";
import type { PasskeyWalletPage } from "@jabat/react";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { cloud, isDemoCloud } from "./cloud.ts";
import { type DeviceRecord, isBackedUp, isInPasskey } from "./device.ts";
import type { FingerprintWallet } from "./use-wallet.ts";
import { formatDate } from "./welcome.tsx";

export interface ManageProps {
  readonly wallet: FingerprintWallet;
  readonly record: DeviceRecord;
}

/** The overview: what protects the wallet, and what is missing. */
export function Overview({
  record,
  onOpen,
}: Pick<ManageProps, "record"> & {
  readonly onOpen: (page: PasskeyWalletPage) => void;
}): ReactElement {
  const { vault, isInCloud, hasPhrase } = record;
  const { length } = vault.passkeys;
  const backupStatus = isInCloud
    ? `In ${cloud.name}`
    : isInPasskey(record)
      ? "In your passkey"
      : "Not saved";
  const rows: readonly { page: PasskeyWalletPage; name: string; status: string }[] = [
    { page: "backup", name: "Backup", status: backupStatus },
    {
      page: "phrase",
      name: "Recovery phrase",
      status: hasPhrase ? "Written down" : "Not written down",
    },
    {
      page: "passkeys",
      name: "Passkeys",
      status: length === 1 ? "1 passkey" : `${length} passkeys`,
    },
  ];
  return (
    <section>
      {!isBackedUp(record) && (
        <p className="warning" role="alert">
          There is no backup yet. If this browser loses its data, the wallet is gone.
        </p>
      )}
      <div className="rows">
        {rows.map(({ page, name, status }) => (
          <button key={page} type="button" className="jabat-row" onClick={() => onOpen(page)}>
            <span className="jabat-name">{name}</span>
            <span className="jabat-action">{status}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

interface PageProps extends ManageProps {
  readonly page: PasskeyWalletPage;
  readonly onClose: () => void;
}

export function ManagePage({ page, onClose, ...props }: PageProps): ReactElement {
  const { isBusy } = props.wallet;
  const back = (
    <button
      type="button"
      className="jabat-button jabat-secondary"
      disabled={isBusy}
      onClick={onClose}
    >
      Back
    </button>
  );
  if (page === "backup") {
    return (
      <Backup {...props} onRemoved={onClose}>
        {back}
      </Backup>
    );
  }
  if (page === "phrase") return <Phrase {...props}>{back}</Phrase>;
  return <Passkeys {...props}>{back}</Passkeys>;
}

type SectionProps = ManageProps & { readonly children: ReactNode };

function Backup({
  wallet,
  record,
  onRemoved,
  children,
}: SectionProps & { readonly onRemoved: () => void }): ReactElement {
  const { run, saveToCloud, forget, isBusy } = wallet;
  const { isInCloud, vault } = record;
  const needsNoCopy = isInPasskey(record);
  return (
    <section>
      <h2>Backup</h2>
      {needsNoCopy && (
        <p>
          Your password manager keeps this wallet with your passkey. On another device, choose “I
          have a wallet” and use your fingerprint. If you delete the passkey, only your recovery
          phrase brings the wallet back.
        </p>
      )}
      <p>
        {isInCloud
          ? `${cloud.name} has a copy of your wallet. On another device, choose “Other ways” to open it.`
          : needsNoCopy
            ? vault.passkeys.length > 1
              ? `Your other passkeys only work together with a copy in ${cloud.name}. It is encrypted, so ${cloud.name} cannot open it.`
              : `You can also save an encrypted copy to ${cloud.name}. That is only needed for more passkeys.`
            : `Save an encrypted copy to ${cloud.name}. It can only be opened with your passkey, not by ${cloud.name}.`}
      </p>
      {isDemoCloud && (
        <p className="hint">
          The demo cloud stands in for Google Drive, and is only in this browser.
        </p>
      )}
      <div className="actions">
        <button
          type="button"
          className={isInCloud || needsNoCopy ? "jabat-button jabat-secondary" : "jabat-button"}
          disabled={isBusy}
          onClick={() => void run(saveToCloud)}
        >
          {isInCloud ? "Save again" : `Save to ${cloud.name}`}
        </button>
        {children}
      </div>
      <h3>Remove from this browser</h3>
      <p>
        {isBackedUp(record)
          ? "You can open the wallet again from your backup."
          : "Make a backup first, or you lose the wallet for good."}
      </p>
      <button
        type="button"
        className="jabat-button jabat-secondary"
        disabled={isBusy || !isBackedUp(record)}
        onClick={() => {
          forget();
          onRemoved();
        }}
      >
        Remove wallet
      </button>
    </section>
  );
}

/** How long the phrase stays on the screen, in case the user walks away. */
const PHRASE_VISIBLE_MS = 2 * 60_000;

function Phrase({ wallet, record, children }: SectionProps): ReactElement {
  const { run, unlock, confirmPhrase, isBusy } = wallet;
  const [phrase, setPhrase] = useState<string | null>(null);

  useEffect(() => {
    if (!phrase) return;
    const hide = (): void => setPhrase(null);
    const hideIfAway = (): void => {
      if (document.visibilityState === "hidden") hide();
    };
    const timer = setTimeout(hide, PHRASE_VISIBLE_MS);
    document.addEventListener("visibilitychange", hideIfAway);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hideIfAway);
    };
  }, [phrase]);

  return (
    <section>
      <h2>Recovery phrase</h2>
      <p>
        These twelve words bring your wallet back even if you lose your passkey. Write them on
        paper. Whoever reads them owns the wallet.
      </p>
      {phrase && (
        <ol className="phrase">
          {phrase.split(" ").map((word, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: A word can be there twice.
            <li key={index}>{word}</li>
          ))}
        </ol>
      )}
      <div className="actions">
        {phrase ? (
          <button
            type="button"
            className="jabat-button"
            onClick={() => {
              confirmPhrase();
              setPhrase(null);
            }}
          >
            I have written it down
          </button>
        ) : (
          <button
            type="button"
            className={record.hasPhrase ? "jabat-button jabat-secondary" : "jabat-button"}
            disabled={isBusy}
            onClick={async () => setPhrase(await run(() => unlock(toRecoveryPhrase)))}
          >
            Show with fingerprint
          </button>
        )}
        {children}
      </div>
    </section>
  );
}

function Passkeys({ wallet, record, children }: SectionProps): ReactElement {
  const { run, addPasskey, removePasskey, isBusy } = wallet;
  const { passkeys } = record.vault;
  return (
    <section>
      <h2>Passkeys</h2>
      <p>
        Each of these opens your wallet. Add one from another device or password manager, so that
        losing one does not lock you out. Then keep a copy of the wallet in {cloud.name}, because
        only the first passkey can do without.
      </p>
      <ul className="passkeys">
        {passkeys.map(({ id, rpId, provider, isSynced, createdAt }) => (
          <li key={id}>
            <span>
              <b>{provider ?? "Passkey"}</b>
              <small>
                {isSynced ? "On all your devices" : "Only on the device that made it"}
                {rpId !== location.hostname && `, for ${rpId}`}. Added {formatDate(createdAt)}.
              </small>
            </span>
            {passkeys.length > 1 && (
              <button
                type="button"
                className="jabat-button jabat-secondary"
                disabled={isBusy}
                onClick={() => void run(() => removePasskey(id))}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="actions">
        <button
          type="button"
          className="jabat-button"
          disabled={isBusy}
          onClick={() => void run(addPasskey)}
        >
          Add a passkey
        </button>
        {children}
      </div>
    </section>
  );
}
