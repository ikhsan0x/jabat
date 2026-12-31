import abstract from "./icons/abstract.svg";
import arbitrum from "./icons/arbitrum.svg";
import avalanche from "./icons/avalanche.svg";
import base from "./icons/base.svg";
import berachain from "./icons/berachain.svg";
import bnb from "./icons/bnb.svg";
import celo from "./icons/celo.svg";
import ethereum from "./icons/ethereum.svg";
import gnosis from "./icons/gnosis.svg";
import hyperevm from "./icons/hyperevm.svg";
import ink from "./icons/ink.svg";
import kisinode from "./icons/kisinode.svg";
import linea from "./icons/linea.svg";
import mantle from "./icons/mantle.svg";
import monad from "./icons/monad.svg";
import optimism from "./icons/optimism.svg";
import polygon from "./icons/polygon.svg";
import ronin from "./icons/ronin.svg";
import scroll from "./icons/scroll.svg";
import solana from "./icons/solana.svg";
import soneium from "./icons/soneium.svg";
import sonic from "./icons/sonic.svg";
import unichain from "./icons/unichain.svg";
import world from "./icons/world.svg";
import zksync from "./icons/zksync.svg";

/** The icons of the known networks. THIRD-PARTY-NOTICES.md says where they come from. */
export const networkIcons: Readonly<Record<string, string>> = {
  "eip155:1": ethereum,
  "eip155:10": optimism,
  "eip155:56": bnb,
  "eip155:100": gnosis,
  "eip155:130": unichain,
  "eip155:137": polygon,
  "eip155:143": monad,
  "eip155:146": sonic,
  "eip155:324": zksync,
  "eip155:480": world,
  "eip155:999": hyperevm,
  "eip155:1868": soneium,
  "eip155:2020": ronin,
  "eip155:2741": abstract,
  "eip155:5000": mantle,
  "eip155:5474": kisinode,
  "eip155:8453": base,
  "eip155:42161": arbitrum,
  "eip155:42220": celo,
  "eip155:43114": avalanche,
  "eip155:57073": ink,
  "eip155:59144": linea,
  "eip155:80094": berachain,
  "eip155:534352": scroll,
  "eip155:84532": base,
  "eip155:421614": arbitrum,
  "eip155:11155111": ethereum,
  "eip155:11155420": optimism,
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": solana,
  "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1": solana,
};
