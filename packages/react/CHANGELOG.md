# @jabat/react

## 0.3.0

### Minor Changes

- c0f07db: Apps can use Kisinode (`eip155:5474`), a test network whose accounts have post-quantum keys. Its wallet appears in the
  connect window, and connects, signs in, and sends KISI, tokens and batches. Addresses are shown as `kisi…`, and names that
  end in `.kisi` work. `verifySignIn` accepts these accounts if you pass an RPC URL for the network.

  `watchExtensions` leaves out extensions that cannot be used on any of the chains, and `JabatError` has the new code
  `blocked`, for a wallet whose window the browser did not open.
- 317a59c: Users can choose a theme for the windows: light, dark, `midnight`, `sogan`, `rimba` or `senja`. The button for it is at the
  top of the window to connect and of the account window, and the browser remembers the choice. Until then, the windows look
  like the app, as before. The new option `theme` sets another default, and `choices: []` takes the choice away.

### Patch Changes

- Updated dependencies [c0f07db]
  - @jabat/core@0.3.0

## 0.2.0

### Patch Changes

- 8612394: The button to change the account has its visible address in its name, so that voice control can press it.
- fd64d5f: The settings of a fingerprint wallet say how to get it back, because that needs no cloud any more.
- @jabat/core@0.2.0

## 0.1.1

### Patch Changes

- "Max" leaves enough for the fee in every wallet. Those that allow for higher prices than most, such as wallets
  made with viem, refused to send everything.
- @jabat/core@0.1.1

## 0.1.0

### Minor Changes

- First release. Experimental: the protocol can still change, and nobody has audited it.

### Patch Changes

- Updated dependencies
  - @jabat/core@0.1.0
