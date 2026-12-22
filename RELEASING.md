# Releasing

All packages have the same version.

1. Run `pnpm changeset version`. It raises the versions and writes the changelogs from the files in
   `.changeset`.
2. Run `pnpm install --lockfile-only`, commit everything, and push it to `main`.
3. Tag that commit with the version, for example `v0.2.0`, and push the tag. The
   [release workflow](.github/workflows/release.yml) checks and publishes the packages.

## The first time

npm accepts the workflow only for packages that exist. So the first release happens on a computer, by
someone who owns the `jabat` organization on npm:

```bash
npm login
```

```bash
pnpm install && pnpm check && pnpm publish --recursive --access public
```

Then, in the settings of each package on npmjs.com, add a trusted publisher: GitHub Actions, the repository
`ikhsan0x/jabat`, and the workflow `release.yml`. It has to publish something within two days, or npm
forgets it. From then on, no one needs a token.
