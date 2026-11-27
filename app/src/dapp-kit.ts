import { createDAppKit } from "@mysten/dapp-kit-react";
import { NETWORK, createSuiClient } from "./lib/suiClient";

export const dAppKit = createDAppKit({
  networks: [NETWORK],
  defaultNetwork: NETWORK,
  // Slush is a hosted web wallet for the public networks; this app runs on localnet only.
  slushWalletConfig: null,
  enableBurnerWallet: import.meta.env.DEV,
  createClient: createSuiClient,
});

// Lets the dApp Kit hooks infer this instance's networks and client type.
declare module "@mysten/dapp-kit-react" {
  interface Register {
    dAppKit: typeof dAppKit;
  }
}
