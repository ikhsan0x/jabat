export interface Page {
  /** The Markdown file, from the root of the repository. The website adds nothing of its own. */
  readonly source: string;
  /** Where it goes, below `/docs/`. Empty for the first page. */
  readonly slug: string;
  readonly title: string;
}

export const sections: readonly { readonly title: string; readonly pages: readonly Page[] }[] = [
  {
    title: "Apps",
    pages: [
      { source: "README.md", slug: "", title: "Introduction" },
      { source: "packages/react/README.md", slug: "react", title: "React" },
      { source: "packages/vanilla/README.md", slug: "vanilla", title: "Any website" },
      { source: "packages/wagmi/README.md", slug: "wagmi", title: "wagmi" },
      { source: "packages/core/README.md", slug: "core", title: "Your own interface" },
    ],
  },
  {
    title: "Wallets",
    pages: [
      { source: "docs/WALLETS.md", slug: "wallets", title: "Add Jabat to a wallet" },
      { source: "packages/passkey/README.md", slug: "passkey", title: "Fingerprint wallets" },
    ],
  },
  {
    title: "Reference",
    pages: [
      { source: "packages/relay/README.md", slug: "relay", title: "Run a relay" },
      { source: "docs/PROTOCOL.md", slug: "protocol", title: "Protocol" },
    ],
  },
];

export const pages: readonly Page[] = sections.flatMap((section) => section.pages);
