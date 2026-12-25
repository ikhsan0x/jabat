import { fromRecoveryPhrase, hasPasskeyFor, openVault, type Vault } from "@jabat/passkey";
import { type ReactElement, useState } from "react";
import { cloud, isDemoCloud } from "./cloud.ts";
import type { FingerprintWallet } from "./use-wallet.ts";

type Step =
  | { readonly kind: "start" }
  | { readonly kind: "other" }
  | { readonly kind: "found"; readonly vaults: readonly Vault[]; readonly isInCloud: boolean }
  /** The vault is open, but its passkeys belong to a domain that the wallet had before. */
  | {
      readonly kind: "move";
      readonly vault: Vault;
      readonly secret: Uint8Array;
      readonly isInCloud: boolean;
    }
  | { readonly kind: "phrase" };

const START: Step = { kind: "start" };

interface WelcomeProps {
  readonly wallet: FingerprintWallet;
  /** A wallet that was handed over by the old domain. */
  readonly movedVault: Vault | null;
}

/** Leads to a wallet on this device: a new one, one from the cloud, or one from a phrase. */
export function Welcome({ wallet, movedVault }: WelcomeProps): ReactElement {
  const { run, create, restore, protect, adopt, isBusy } = wallet;
  const [step, setStep] = useState<Step>(
    movedVault ? { kind: "found", vaults: [movedVault], isInCloud: false } : START,
  );
  const [phrase, setPhrase] = useState("");

  const lookInCloud = async (): Promise<void> => {
    await cloud.connect();
    const vaults = await cloud.load();
    if (vaults.length === 0) throw new Error(`There is no wallet in ${cloud.name}.`);
    setStep({ kind: "found", vaults, isInCloud: true });
  };

  const openFound = async (vault: Vault, isInCloud: boolean): Promise<void> => {
    const secret = await openVault(vault);
    if (hasPasskeyFor(vault)) await adopt(vault, secret, { isInCloud });
    // Browsers want a click for every question, so ask for one before the next.
    else setStep({ kind: "move", vault, secret, isInCloud });
  };

  const goTo = (kind: "start" | "other" | "phrase") => (): void => setStep({ kind });

  const back = (
    <button
      type="button"
      className="jabat-button jabat-secondary"
      disabled={isBusy}
      onClick={goTo("start")}
    >
      Back
    </button>
  );

  switch (step.kind) {
    case "start":
      return (
        <section>
          <h2>Open or create your wallet</h2>
          <p>
            Your fingerprint, face or screen lock takes the place of a password. Your password
            manager brings the wallet to your other devices.
          </p>
          <div className="actions">
            <button
              type="button"
              className="jabat-button"
              disabled={isBusy}
              onClick={() => void run(create)}
            >
              Create with fingerprint
            </button>
            <button
              type="button"
              className="jabat-button jabat-secondary"
              disabled={isBusy}
              onClick={() => void run(restore)}
            >
              I have a wallet
            </button>
            <button
              type="button"
              className="jabat-button jabat-secondary"
              disabled={isBusy}
              onClick={goTo("other")}
            >
              Other ways
            </button>
          </div>
          <p className="hint">
            For a new wallet, your device asks twice: to save a passkey, and to check that it works.
          </p>
        </section>
      );
    case "other":
      return (
        <section>
          <h2>Other ways to your wallet</h2>
          <p>
            For a wallet with a copy in {cloud.name}, or one whose recovery phrase you wrote down.
          </p>
          {isDemoCloud && (
            <p className="hint">
              The demo cloud stands in for Google Drive, and is only in this browser.
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="jabat-button"
              disabled={isBusy}
              onClick={() => void run(lookInCloud)}
            >
              Continue with {cloud.name}
            </button>
            <button
              type="button"
              className="jabat-button jabat-secondary"
              disabled={isBusy}
              onClick={goTo("phrase")}
            >
              Use a recovery phrase
            </button>
            {back}
          </div>
        </section>
      );
    case "found":
      return (
        <section>
          <h2>Welcome back</h2>
          <p>Your wallet is here. Open it with the passkey you made for it.</p>
          <div className="actions">
            {step.vaults.map((vault) => (
              <button
                key={vault.id}
                type="button"
                className="jabat-button"
                disabled={isBusy}
                onClick={() => void run(() => openFound(vault, step.isInCloud))}
              >
                {step.vaults.length > 1
                  ? `Open the wallet of ${dateOf(vault)}`
                  : "Open with fingerprint"}
              </button>
            ))}
            {back}
          </div>
        </section>
      );
    case "move":
      return (
        <section>
          <h2>This wallet has moved</h2>
          <p>
            It used to be at {step.vault.passkeys[0]?.rpId}. Add a passkey for {location.hostname},
            and you no longer need the old address.
          </p>
          <div className="actions">
            <button
              type="button"
              className="jabat-button"
              disabled={isBusy}
              onClick={() => void run(() => adopt(step.vault, step.secret, step))}
            >
              Add a passkey
            </button>
          </div>
        </section>
      );
    case "phrase":
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => protect(fromRecoveryPhrase(phrase)));
          }}
        >
          <h2>Use a recovery phrase</h2>
          <label htmlFor="phrase">
            Type the twelve words in their order. Use a phrase for tests, never one with real funds.
          </label>
          <textarea
            id="phrase"
            rows={4}
            value={phrase}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => setPhrase(event.target.value)}
          />
          <div className="actions">
            <button type="submit" className="jabat-button" disabled={isBusy || !phrase.trim()}>
              Open and add fingerprint
            </button>
            {back}
          </div>
        </form>
      );
  }
}

export function dateOf(vault: Vault): string {
  return formatDate(Math.min(...vault.passkeys.map(({ createdAt }) => createdAt)));
}

export function formatDate(time: number): string {
  return new Date(time).toLocaleDateString("en", { dateStyle: "medium" });
}
