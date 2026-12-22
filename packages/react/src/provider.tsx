import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { INITIAL_STATE, type JabatConfig, type JabatState, JabatStore } from "./store.ts";

const JabatContext = createContext<JabatStore | null>(null);

export interface JabatProviderProps {
  /** Read once, when the provider mounts. */
  readonly config: JabatConfig;
  readonly children?: ReactNode;
}

export function JabatProvider({ config, children }: JabatProviderProps): ReactElement {
  const [store] = useState(() => new JabatStore(config));
  useEffect(() => store.start(), [store]);
  return <JabatContext.Provider value={store}>{children}</JabatContext.Provider>;
}

export type UseJabatResult = JabatState & Pick<JabatStore, "connect" | "cancel" | "disconnect">;

/** Returns the current connection and the functions that change it. */
export function useJabat(): UseJabatResult {
  const store = useContext(JabatContext);
  if (!store) throw new Error("useJabat must be used inside a JabatProvider");
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, () => INITIAL_STATE);
  const { connect, cancel, disconnect } = store;
  return { ...state, connect, cancel, disconnect };
}
