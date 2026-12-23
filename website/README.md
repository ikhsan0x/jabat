# Website

The example app and the documentation, at [jabat.kevincode.space](https://jabat.kevincode.space).

The documentation is made from the Markdown files of the repository, so edit those. To add a page, list its
file in `pages.ts`. The build fails if a link leads nowhere.

```bash
pnpm website
```

This writes everything to `website/dist`. All of it is static files, except for signing in to the demo. The
script in `worker.ts` does that, and keeps nothing but cookies.

## Deployment

The [website workflow](../.github/workflows/website.yml) publishes every change on `main` to Cloudflare
Workers. It needs two secrets in the settings of the repository, and only builds the site without them:

| Secret                  | Value                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | The id of the account                                                                 |
| `CLOUDFLARE_API_TOKEN`  | A token from the template "Edit Cloudflare Workers", limited to that account and zone |

Before the first deployment, give the script a secret to sign its cookies with. Changing it signs everyone out:

```bash
openssl rand -hex 32 | pnpm dlx wrangler secret put SESSION_SECRET
```

To let the fingerprint wallet use Google Drive, set the variable `GOOGLE_CLIENT_ID` there as well.
