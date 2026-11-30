import type { ClientWithCoreApi } from "@mysten/sui/client";
import { SuiGrpcClient } from "@mysten/sui/grpc";

export const NETWORK = "testnet";

const GRPC_URL = "https://fullnode.testnet.sui.io:443";
export const GRAPHQL_URL = "https://graphql.testnet.sui.io/graphql";

export function createSuiClient(): ClientWithCoreApi {
  return new SuiGrpcClient({ network: NETWORK, baseUrl: GRPC_URL });
}
