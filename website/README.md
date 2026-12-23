# Website

The front page, the documentation and the example app, at [jabat.kevincode.space](https://jabat.kevincode.space).

| Part                              | Made from                                                        |
| --------------------------------- | ---------------------------------------------------------------- |
| Front page                        | `src/landing.html`, with drawings and examples from `landing.ts` |
| `/docs/`                          | The Markdown files of the repository, as listed in `pages.ts`    |
| `/terms` and `/privacy`           | [terms.md](terms.md) and [privacy.md](privacy.md)                |
| `/demo`, `/wallet` and `/passkey` | [The example app](../examples/react-app)                         |
| `/vanilla/`                       | [The example without a framework](../examples/vanilla)           |
| The logo                          | `brand.ts`, see [brand](../brand)                                |

The examples on the front page come from the documentation, so edit them there. The build fails if a link leads nowhere.

```bash
pnpm website
```

This writes everything to `website/dist`. All of it is static files, except for signing in to the demo. The
script in `worker.ts` does that, and keeps nothing but cookies.

**When you change what happens to data, change [privacy.md](privacy.md) too.** This goes for the relay, the demo and the
hosts that the pages may talk to.

## Movement

The style sheet describes how every drawing ends. Animations only lead up to that, so nothing is missing without the script,
in older browsers, or for users who want less motion. `src/landing.ts` starts them when they come into view, and all of
them come to an end. The security policy allows no `style` attributes, so set what depends on data from the script.

## Deployment

Every change on `main` is published to Cloudflare Workers, once it has passed all tests. That is the last step of the
[CI workflow](../.github/workflows/ci.yml). If a test fails, the website stays as it is. To publish it again without a
change, start that workflow by hand.

This needs two secrets in the settings of the repository. Without them, the site is only built:

| Secret                  | Value                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | The id of the account                                                                 |
| `CLOUDFLARE_API_TOKEN`  | A token from the template "Edit Cloudflare Workers", limited to that account and zone |

Before the first deployment, give the script a secret to sign its cookies with. Changing it signs everyone out:

```bash
openssl rand -hex 32 | pnpm dlx wrangler secret put SESSION_SECRET
```

To let the fingerprint wallet use Google Drive, set the variable `GOOGLE_CLIENT_ID` there as well.
