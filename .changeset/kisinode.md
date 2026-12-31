---

"@jabat/core": minor
"@jabat/react": minor
"@jabat/vanilla": minor
---

Apps can use Kisinode (`eip155:5474`), a test network whose accounts have post-quantum keys. Its wallet appears in the
connect window, and connects, signs in, and sends KISI, tokens and batches. Addresses are shown as `kisi…`, and names that
end in `.kisi` work. `verifySignIn` accepts these accounts if you pass an RPC URL for the network.

`watchExtensions` leaves out extensions that cannot be used on any of the chains, and `JabatError` has the new code
`blocked`, for a wallet whose window the browser did not open.
