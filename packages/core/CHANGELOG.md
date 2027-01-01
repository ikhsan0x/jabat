# @jabat/core

## 0.3.0

### Minor Changes

- c0f07db: Apps can use Kisinode (`eip155:5474`), a test network whose accounts have post-quantum keys. Its wallet appears in the
  connect window, and connects, signs in, and sends KISI, tokens and batches. Addresses are shown as `kisi…`, and names that
  end in `.kisi` work. `verifySignIn` accepts these accounts if you pass an RPC URL for the network.

  `watchExtensions` leaves out extensions that cannot be used on any of the chains, and `JabatError` has the new code
  `blocked`, for a wallet whose window the browser did not open.

## 0.2.0

No changes in this release.

## 0.1.1

No changes in this release.

## 0.1.0

### Minor Changes

- First release. Experimental: the protocol can still change, and nobody has audited it.
