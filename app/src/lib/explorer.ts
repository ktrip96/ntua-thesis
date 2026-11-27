export type ExplorerEntity = "tx" | "object" | "address";

// Polymedia is the only hosted explorer that can read a local node.
export const EXPLORER_NAME = "Polymedia Explorer";

const PATHS: Record<ExplorerEntity, string> = { tx: "txblock", object: "object", address: "address" };

export function explorerUrl(entity: ExplorerEntity, id: string): string {
  return `https://explorer.polymedia.app/${PATHS[entity]}/${id}?network=local`;
}
