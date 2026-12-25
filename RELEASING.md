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

## Without a token

The first release used a token, which is still in the secret `NPM_TOKEN` of the repository until it expires. npm can
recognise the workflow instead. Set that up shortly before the next release, because npm forgets a trusted publisher
that publishes nothing within two days. In the settings of each package on npmjs.com, add one:

- **Publisher**: GitHub Actions
- **Repository**: `ikhsan0x/jabat`
- **Workflow**: `release.yml`
- **Allowed actions**: leave both boxes empty. Staging is always allowed, and the workflow needs nothing else

Then delete the secret and the token.

## A new package

npm knows no trusted publisher for a package that does not exist yet. So its first version needs a token again: on
npmjs.com, under **Access Tokens**, with the permission **Read and write (stage only)** for the scope `@jabat`. Put it
into the repository secret `NPM_TOKEN`, and delete it afterwards.
