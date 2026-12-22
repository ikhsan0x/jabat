import backpack from "./icons/backpack.webp";
import binance from "./icons/binance.webp";
import bitget from "./icons/bitget.webp";
import bybit from "./icons/bybit.webp";
import coin98 from "./icons/coin98.webp";
import coinbase from "./icons/coinbase.webp";
import core from "./icons/core.webp";
import cryptoCom from "./icons/crypto-com.webp";
import ctrl from "./icons/ctrl.webp";
import enkrypt from "./icons/enkrypt.webp";
import flow from "./icons/flow.webp";
import gate from "./icons/gate.webp";
import hashpack from "./icons/hashpack.webp";
import hot from "./icons/hot.webp";
import keplr from "./icons/keplr.webp";
import magicEden from "./icons/magic-eden.webp";
import mathwallet from "./icons/mathwallet.webp";
import metamask from "./icons/metamask.webp";
import nightly from "./icons/nightly.webp";
import nufi from "./icons/nufi.webp";
import okx from "./icons/okx.webp";
import onekey from "./icons/onekey.webp";
import phantom from "./icons/phantom.webp";
import rabby from "./icons/rabby.webp";
import rainbow from "./icons/rainbow.webp";
import ronin from "./icons/ronin.webp";
import safepal from "./icons/safepal.webp";
import subwallet from "./icons/subwallet.webp";
import taho from "./icons/taho.webp";
import talisman from "./icons/talisman.webp";
import tokenpocket from "./icons/tokenpocket.webp";
import trust from "./icons/trust.webp";
import uniswap from "./icons/uniswap.webp";
import wigwam from "./icons/wigwam.webp";
import zerion from "./icons/zerion.webp";
import type { SuggestedWallet } from "./suggested-wallet.ts";

/**
 * Extension wallets to suggest when they are not installed, most used first.
 *
 * Each `rdns` was read from the code of the published extension, because the public lists have
 * several wrong ones. Each `appLink` comes from the documentation of the wallet. CONTRIBUTING.md
 * explains how to add a wallet. One that is missing here still shows up when it is installed.
 */
export const catalog: readonly SuggestedWallet[] = [
  {
    name: "MetaMask",
    rdns: ["io.metamask"],
    icon: metamask,
    website: "https://metamask.io/",
    chromeId: "nkbihfbeogaeaoehlefnkodbefgpgknn",
    hasApp: true,
    appLink: (url) => `https://link.metamask.io/dapp/${url.replace("https://", "")}`,
  },
  {
    name: "Binance Wallet",
    rdns: ["com.binance.wallet", "wallet.binance.com"],
    icon: binance,
    website: "https://www.binance.com/en/web3wallet",
    chromeId: "cadiboklkpojfamcoggejbbdjcoiljjk",
    hasApp: true,
  },
  {
    name: "Phantom",
    rdns: ["app.phantom"],
    icon: phantom,
    website: "https://phantom.com/",
    chromeId: "bfnaelmomeimhlpmgjnjophhpkkoljpa",
    hasApp: true,
    appLink: (url) =>
      `https://phantom.com/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(url)}`,
  },
  {
    name: "Coinbase Wallet",
    rdns: ["com.coinbase.wallet"],
    icon: coinbase,
    website: "https://wallet.coinbase.com/",
    chromeId: "hnfanknocfeofbddgcijnmhnfnkdnaad",
    hasApp: true,
    appLink: (url) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url)}`,
  },
  {
    name: "OKX Wallet",
    rdns: ["com.okex.wallet"],
    icon: okx,
    website: "https://web3.okx.com/",
    chromeId: "mcohilncbfahbmgdjkbpemcciiolgcge",
    hasApp: true,
    appLink: (url) => {
      const appUrl = `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`;
      return `https://web3.okx.com/download?deeplink=${encodeURIComponent(appUrl)}`;
    },
  },
  {
    name: "Trust Wallet",
    rdns: ["com.trustwallet.app"],
    icon: trust,
    website: "https://trustwallet.com/",
    chromeId: "egjidjbpglichdcondbcbdnbeeppgdph",
    hasApp: true,
  },
  {
    name: "Keplr",
    rdns: ["app.keplr"],
    icon: keplr,
    website: "https://keplr.app/",
    chromeId: "dmkamcknogkgcdfhhbddcghachkejeap",
    hasApp: true,
  },
  {
    name: "Ronin Wallet",
    rdns: ["com.roninchain.wallet"],
    icon: ronin,
    website: "https://wallet.roninchain.com/",
    chromeId: "fnjhmkhhmkbjkkabndcnnogagogbneec",
    hasApp: true,
    appLink: (url) => `https://wallet.roninchain.com/in_app_browser?url=${encodeURIComponent(url)}`,
  },
  {
    name: "Rabby Wallet",
    rdns: ["io.rabby"],
    icon: rabby,
    website: "https://rabby.io/",
    chromeId: "acmacodkjbdgmoleebolmdjonilkdbch",
    hasApp: true,
  },
  {
    name: "Backpack",
    rdns: ["app.backpack"],
    icon: backpack,
    website: "https://backpack.app/",
    chromeId: "aflkmfhebedbjioipglgcbcmnbpgliof",
    hasApp: true,
    appLink: (url) =>
      `https://backpack.app/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(url)}`,
  },
  {
    name: "Bitget Wallet",
    rdns: ["com.bitget.web3"],
    icon: bitget,
    website: "https://web3.bitget.com/",
    chromeId: "jiidiaalihmmhddjgbnbgdfflelocpak",
    hasApp: true,
    appLink: (url) => `https://bkcode.vip?action=dapp&url=${encodeURIComponent(url)}`,
  },
  {
    name: "Bybit Wallet",
    rdns: ["com.bybit"],
    icon: bybit,
    website: "https://www.bybit.com/web3/",
    chromeId: "pdliaogehgdbhbnmkklieghmmjkpigpa",
    hasApp: true,
  },
  {
    name: "Magic Eden Wallet",
    rdns: ["io.magiceden.wallet"],
    icon: magicEden,
    website: "https://wallet.magiceden.io/",
    chromeId: "mkpegjkblkkefacfnmkajcjmabijhclg",
    hasApp: true,
  },
  {
    name: "Ctrl Wallet",
    rdns: ["io.xdefi"],
    icon: ctrl,
    website: "https://ctrl.xyz/",
    chromeId: "hmeobnfnfcmdkdcmlblgagmfpfboieaf",
    hasApp: false,
  },
  {
    name: "HashPack",
    rdns: ["app.hashpack"],
    icon: hashpack,
    website: "https://www.hashpack.app/",
    chromeId: "gjagmgiddbbciopjhllkdnddhcglnemk",
    hasApp: true,
  },
  {
    name: "SafePal",
    rdns: ["https://www.safepal.com/download"],
    icon: safepal,
    website: "https://www.safepal.com/",
    chromeId: "lgmpcpglpngdoalbgeoldeajfclnhafa",
    hasApp: true,
  },
  {
    name: "SubWallet",
    rdns: ["app.subwallet"],
    icon: subwallet,
    website: "https://www.subwallet.app/",
    chromeId: "onhogfjeacnfoofkfgppdlbmlmnplgbn",
    hasApp: true,
  },
  {
    name: "Talisman",
    rdns: ["xyz.talisman"],
    icon: talisman,
    website: "https://talisman.xyz/",
    chromeId: "fijngjgcjhjmmpcmkeiomlglpeiijkld",
    hasApp: true,
  },
  {
    name: "Uniswap Extension",
    rdns: ["org.uniswap.app"],
    icon: uniswap,
    website: "https://wallet.uniswap.org/",
    chromeId: "nnpmfplkfogfpmcngplhnbdnnilmcdcg",
    hasApp: true,
  },
  {
    name: "Zerion",
    rdns: ["io.zerion.wallet"],
    icon: zerion,
    website: "https://zerion.io/",
    chromeId: "klghhnkeealcohjjanjjdaeeggmfmlpl",
    hasApp: true,
  },
  {
    name: "Nightly",
    rdns: ["app.nightly"],
    icon: nightly,
    website: "https://nightly.app/",
    chromeId: "fiikommddbeccaoicoejoniammnalkfa",
    hasApp: true,
  },
  {
    name: "TokenPocket",
    rdns: ["pro.tokenpocket"],
    icon: tokenpocket,
    website: "https://tokenpocket.pro/",
    chromeId: "mfgccjchihfkkindfppnaooecgfneiii",
    hasApp: true,
  },
  {
    name: "Crypto.com Onchain",
    rdns: ["com.crypto.wallet"],
    icon: cryptoCom,
    website: "https://crypto.com/onchain",
    chromeId: "hifafgmccdpekplomjjkcfgodnhcellj",
    hasApp: true,
  },
  {
    name: "HOT Wallet",
    rdns: ["org.hot-labs"],
    icon: hot,
    website: "https://hot-labs.org/",
    chromeId: "mpeengabcnhhjjgleiodimegnkpcenbk",
    hasApp: true,
  },
  {
    name: "Rainbow",
    rdns: ["me.rainbow"],
    icon: rainbow,
    website: "https://rainbow.me/",
    chromeId: "opfgelmcmbiajamepnmloijbpoleiama",
    hasApp: true,
  },
  {
    name: "Coin98 Wallet",
    rdns: ["coin98.com"],
    icon: coin98,
    website: "https://coin98.com/wallet",
    chromeId: "aeachknmefphepccionboohckonoeemg",
    hasApp: true,
  },
  {
    name: "Core",
    rdns: ["app.core.extension"],
    icon: core,
    website: "https://core.app/",
    chromeId: "agoakfejjabomempkjlepdflaleeobhb",
    hasApp: true,
  },
  {
    name: "Enkrypt",
    rdns: ["com.enkrypt"],
    icon: enkrypt,
    website: "https://www.enkrypt.com/",
    chromeId: "kkpllkodjeloidieedojogacfhpaihoh",
    hasApp: false,
  },
  {
    name: "Gate Wallet",
    rdns: ["io.gate.wallet"],
    icon: gate,
    website: "https://www.gate.com/",
    chromeId: "cpmkedoipcpimgecpmgpldfpohjplkpp",
    hasApp: true,
  },
  {
    name: "MathWallet",
    rdns: ["com.mathglobal.mathwallet"],
    icon: mathwallet,
    website: "https://mathwallet.org/",
    chromeId: "afbcbjpbpfadlkmhmclhkeeodmamcflc",
    hasApp: true,
  },
  {
    name: "Taho",
    rdns: ["xyz.taho.wallet"],
    icon: taho,
    website: "https://taho.xyz/",
    chromeId: "eajafomhmkipbjmfmhebemolkcicgfmd",
    hasApp: false,
  },
  {
    name: "OneKey",
    rdns: ["so.onekey.app.wallet"],
    icon: onekey,
    website: "https://onekey.so/",
    chromeId: "jnmbobjmhlngoefaiojfljckilhhlhcj",
    hasApp: true,
  },
  {
    name: "Flow Wallet",
    rdns: ["com.flowfoundation.wallet"],
    icon: flow,
    website: "https://wallet.flow.com/",
    chromeId: "hpclkefagolihohboafpheddmmgdffjm",
    hasApp: true,
  },
  {
    name: "NuFi",
    rdns: ["fi.nu"],
    icon: nufi,
    website: "https://nu.fi/",
    chromeId: "gpnihlnnodeiiaakbikldcihojploeca",
    hasApp: false,
  },
  {
    name: "Wigwam",
    rdns: ["com.wigwam.wallet"],
    icon: wigwam,
    website: "https://wigwam.app/",
    chromeId: "lccbohhgfkdikahanoclbdmaolidjdfl",
    hasApp: true,
  },
];
