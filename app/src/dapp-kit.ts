import { createDAppKit } from "@mysten/dapp-kit-react";
import { NETWORK, createSuiClient } from "./lib/suiClient";

export const dAppKit = createDAppKit({
  networks: [NETWORK],
  defaultNetwork: NETWORK,
  slushWalletConfig: { appName: "NFT Barter" },
  // A throwaway key kept in the page: enough to try the app without installing a wallet.
  enableBurnerWallet: import.meta.env.DEV,
  createClient: createSuiClient,
});

// Lets the dApp Kit hooks infer this instance's networks and client type.
declare module "@mysten/dapp-kit-react" {
  interface Register {
    dAppKit: typeof dAppKit;
  }
}
