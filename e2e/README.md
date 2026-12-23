# Browser tests

They use the website like people do: the front page, the demo, its wallets, and the page without a framework.

```bash
pnpm test:browser
```

This builds the website first. To run some of the tests again without that, for example those about sending:

```bash
pnpm --filter @jabat/e2e test send
```

Add `--headed` to watch, or `--ui` to go through the steps one by one.

## What is real, and what is not

| Part                        | In the tests                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| The website                 | As it is deployed, with the headers that Cloudflare adds. See [serve-site.ts](serve-site.ts) |
| Relay, sign-in server       | The real ones, on your computer                                                              |
| Encryption, signatures      | Real, and checked with viem                                                                  |
| Ethereum and other networks | Made up, in [networks.ts](support/networks.ts). The component tests use the same one         |
| Extensions                  | Made up, in [extension.ts](support/extension.ts)                                             |
| Fingerprint reader          | The one that Chromium has for tests                                                          |
| Google Drive                | Made up, in [google.ts](support/google.ts)                                                   |

So they need no internet and no secrets, and nothing can be lost.

## Writing one

Import `test` from [support/test.ts](support/test.ts). Every test then fails by itself if

- something is wrong in the console, such as an error or a violation of the security policy,
- a page asks for anything outside of the test,
- a page is wider than the screen.

Tag a test with `@everywhere` if the size of the screen matters. It then also runs on a phone, and on a screen that is
only 320 pixels wide.

They run in Chromium only. Real phones, Safari, Firefox and real extensions still need a person.
