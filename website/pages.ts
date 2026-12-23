export interface Page {
  /** The Markdown file, from the root of the repository. The website adds nothing of its own. */
  readonly source: string;
  /** Where it goes on the website. */
  readonly path: string;
  readonly title: string;
  /** What search engines and previews of links say about it. */
  readonly description?: string;
}

/** The documentation. */
export const sections: readonly { readonly title: string; readonly pages: readonly Page[] }[] = [
  {
    title: "Apps",
    pages: [
      { source: "README.md", path: "/docs/", title: "Introduction" },
      { source: "packages/react/README.md", path: "/docs/react", title: "React" },
      { source: "packages/vanilla/README.md", path: "/docs/vanilla", title: "Any website" },
      { source: "packages/wagmi/README.md", path: "/docs/wagmi", title: "wagmi" },
      { source: "packages/core/README.md", path: "/docs/core", title: "Your own interface" },
    ],
  },
  {
    title: "Wallets",
    pages: [
      { source: "docs/WALLETS.md", path: "/docs/wallets", title: "Add Jabat to a wallet" },
      { source: "packages/passkey/README.md", path: "/docs/passkey", title: "Fingerprint wallets" },
    ],
  },
  {
    title: "Reference",
    pages: [
      { source: "packages/relay/README.md", path: "/docs/relay", title: "Run a relay" },
      { source: "docs/PROTOCOL.md", path: "/docs/protocol", title: "Protocol" },
    ],
  },
];

/** What visitors agree to, and what happens to their data. */
export const legalPages: readonly Page[] = [
  {
    source: "website/terms.md",
    path: "/terms",
    title: "Terms of Service",
    description: "The rules for using the website, the demo and the public relay of Jabat.",
  },
  {
    source: "website/privacy.md",
    path: "/privacy",
    title: "Privacy Policy",
    description: "What the website, the demo and the public relay of Jabat do with your data.",
  },
];

export const pages: readonly Page[] = [
  ...sections.flatMap((section) => section.pages),
  ...legalPages,
];
