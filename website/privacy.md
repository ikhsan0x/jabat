# Privacy Policy

_In force since 31 December 2026._

This policy covers the website at [jabat.kevincode.space](https://jabat.kevincode.space), the demo app and demo wallets
on it, and the public relay at `jabat-relay.kevincode.space`. The maintainer of Jabat, who is
[ikhsan0x](https://github.com/ikhsan0x) on GitHub ("we"), is responsible for them.

It does not cover apps and wallets that others build with Jabat. The packages send nothing to us, so ask whoever made the
app.

## In short

- There are no analytics, no ads and no tracking, and we do not sell or share data.
- There are no accounts with us. We do not know your name or your email address.
- We never receive your keys, your recovery phrase or your fingerprint.
- The relay cannot read the messages it carries.

## What happens to which data

| Data                                                                  | Where it goes                                                                             | How long                                                        |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Encrypted messages between app and wallet                             | The relay, in memory only                                                                 | Until they are picked up, 24 hours at most                      |
| IP address, when you connect                                          | The relay, in memory only, to limit how much each address can do                          | While you are connected, and about a minute after               |
| Address of your wallet, when you use the demo                         | [PublicNode](https://www.publicnode.com), which reads your balances and transactions      | See [its policy](https://www.publicnode.com/privacy)            |
| The same on the Kisinode network, and your signature when you sign in | `rpc.kevincode.space`, a node of that network, which reads your balances and transactions | It keeps no record of this. Transactions are public for good    |
| Address of your wallet, when you sign in to the demo                  | A signed cookie in your browser. Our server checks it and keeps nothing                   | 24 hours, or until you sign out                                 |
| The connection of the demo                                            | The storage of your browser                                                               | Until you disconnect. It stops working after seven days at most |
| The theme that you choose in the demo                                 | The storage of your browser                                                               | Until you delete the data of this website                       |
| The demo wallets                                                      | The storage of your browser. The fingerprint wallet is encrypted there                    | Until you remove the wallet, or the data of this website        |
| Passkey of the fingerprint wallet                                     | Your password manager, such as Google's or Apple's, which syncs it to your devices        | Until you delete it there                                       |
| Copy of the fingerprint wallet                                        | Your own Google Drive, encrypted, and only if you choose that                             | Until you delete it. See below                                  |

What you type into the example on the front page stays in your browser.

### Cookies

There are two, and only when you sign in to the demo. `jabat-nonce` lasts for 10 minutes and makes sure that a sign-in
is used once. `jabat-session` lasts for 24 hours and keeps you signed in. The demo needs both, and nothing else reads
them.

### Fingerprint and face

Your device checks them, and never passes them on. The website only learns that the check succeeded, and gets a key
that belongs to this website alone. The fingerprint wallet is worked out from that key, in your browser.

The key comes from a passkey. We put the address of this website, the name of the wallet with the date, and random numbers
into it, and nothing else. We do not receive the passkey. Whoever provides your password manager keeps it under their own
policy, and can know that you have a passkey for this website.

### Camera

The demo wallet at `/wallet` uses the camera if you choose to scan a code. The picture is read on your device, and is not
stored or sent.

## Google Drive

The fingerprint wallet can keep a copy in your own Google Drive. It does that only if you connect your Google account.

- **What we ask for:** the permission `drive.appdata`. It opens one hidden folder that belongs to this app. The app cannot
  see any other file of yours, or your name, email address or contacts.
- **What is stored:** one file for each wallet, encrypted with a key that only your passkey can produce. Neither Google nor
  we can open it.
- **What we get:** nothing. Your browser talks to Google directly. The permission is kept in the memory of the page, and is
  gone when you close it.
- **How to delete it:** in Google Drive, open **Settings**, then **Manage apps**, and delete the hidden data of the app. To
  take back the permission, remove the app from
  [the connections of your Google account](https://myaccount.google.com/connections).

The use of information received from Google APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the
Limited Use requirements. It is used for the backup and for nothing else. It is not sold, not used for ads, not used to
train AI models, and not read by people.

## Others who are involved

- [Cloudflare](https://www.cloudflare.com/privacypolicy/) hosts the website.
- [Railway](https://railway.com/legal/privacy) hosts the relay.
- [PublicNode](https://www.publicnode.com/privacy) answers questions about the Ethereum, Optimism and Sepolia networks.
- [Kisinode](https://kisinode.kevincode.space), a test network, answers questions about itself. If you connect its wallet, that
  opens on its own website.
- [Google](https://policies.google.com/privacy), if you connect Google Drive.

As with any website, they see your IP address and technical details of your browser, and may keep logs of their own. Their
servers can be outside Indonesia and outside the country where you live.

Your wallet shows its address to every app that you connect. What happens on a blockchain is public, and nobody can delete
it.

## Your rights

Indonesia's Law No. 27 of 2022 on Personal Data Protection gives you the right to know what data about you is processed, to
have it corrected or deleted, to withdraw your consent, to object, to receive a copy, and to complain to the authority. The
law where you live, such as the GDPR, may give you similar rights.

We keep nothing that would let us find you, so you can do most of this yourself:

1. Choose **Disconnect** in the demo. That also signs you out.
2. Delete the data of this website in the settings of your browser. Write down the recovery phrase first if you want to keep a
   demo wallet.
3. Delete the passkey in your password manager, and the copy in Google Drive if you have one, as described above.

For anything else, contact us.

## Children

The service is not made for children, and we do not knowingly collect data about them.

## Changes

If this policy changes, so does the date at the top.
[Every version](https://github.com/ikhsan0x/jabat/commits/main/website/privacy.md) stays available.

## Contact

Open an [issue on GitHub](https://github.com/ikhsan0x/jabat/issues). Issues are public, so please write only that you have a
question about privacy. We will then agree on a private way to talk.
