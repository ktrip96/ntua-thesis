import type { ClientWithCoreApi } from "@mysten/sui/client";
import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";

export const NETWORK = "localnet";

const LOCALNET_URL = "http://127.0.0.1:9000";

// Localnet (sui 1.67) lacks gRPC ListEvents, so the app uses the JSON-RPC client;
// every read still goes through the transport-agnostic Core API.
export function createSuiClient(): ClientWithCoreApi {
  return new SuiJsonRpcClient({ network: NETWORK, url: LOCALNET_URL });
}
