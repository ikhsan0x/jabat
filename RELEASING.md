# Releasing

All packages have the same version. A release takes two people, or one person twice: whoever pushes a tag starts it,
and a maintainer approves it on npmjs.com. Until then, nobody can install it. So neither a stolen token nor a
broken workflow can publish anything.

1. Run `pnpm changeset version`. It raises the versions and writes the changelogs from the files in
   `.changeset`.
2. Run `pnpm install --lockfile-only`, commit everything, and push it to `main`.
3. Tag that commit with the version, for example `v0.2.0`, and push the tag. Or do it on GitHub: **Releases**,
   **Draft a new release**, and create the tag there.
4. The [release workflow](.github/workflows/release.yml) checks the packages and
   [stages](https://docs.npmjs.com/staged-publishing) them. That takes a few minutes.
5. Open the **Staged Packages** tab in your settings on npmjs.com, compare the versions, and approve all packages. If
   you cannot approve them together, begin with `@jabat/core`, because the others need it.

What is published cannot be changed, and a version cannot be used twice. If something is wrong, reject the packages
instead, fix it, and stage the same version again.

## The first release

npm does not know the workflow yet, so it needs a token once. All of this works in a browser:

1. On npmjs.com, turn on two-factor authentication, and create the free organization `jabat`.
2. Under **Access Tokens**, generate a new token:
   - **Permissions**: Read and write (stage only)
   - **Select Packages**: Only select packages and scopes, `@jabat`
   - **Expiration**: 7 days
3. On GitHub, open **Settings**, **Secrets and variables**, **Actions** of this repository. Add the token as the
   repository secret `NPM_TOKEN`.
4. Push the tag `v0.1.0`, and approve the packages as above. Until then, npm shows a placeholder with the version
   `0.0.0-stage`.

## Without a token

Do this shortly before the next release, because npm forgets a trusted publisher that publishes nothing within two
days. In the settings of each package on npmjs.com, add one:

- **Publisher**: GitHub Actions
- **Repository**: `ikhsan0x/jabat`
- **Workflow**: `release.yml`
- **Allowed actions**: only staging

Then delete the secret `NPM_TOKEN` and the token itself.
