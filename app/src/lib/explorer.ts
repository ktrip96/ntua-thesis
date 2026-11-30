import { NETWORK } from "@/lib/suiClient";

export type ExplorerEntity = "tx" | "object" | "address";

export const EXPLORER_NAME = "Suiscan";

const PATHS: Record<ExplorerEntity, string> = { tx: "tx", object: "object", address: "account" };

export function explorerUrl(entity: ExplorerEntity, id: string): string {
  return `https://suiscan.xyz/${NETWORK}/${PATHS[entity]}/${id}`;
}
