import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";
import { parseOfferedSui, parseOptionalId } from "@/lib/bidFields";
import type { BidObject, Nft } from "@/types";

export interface EnrichedBid {
  bid: BidObject;
  targetNft: Nft | null;
  offeredNfts: Nft[];
  // On the bidder's own bids: the wallet receipt that led to the bid.
  receiptId?: string;
}

export const OBJECT_INCLUDE = { json: true, display: true } as const;
export type ReadObject = SuiClientTypes.Object<typeof OBJECT_INCLUDE>;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function nftFromObject(obj: ReadObject | Error): Nft | null {
  if (obj instanceof Error) return null;

  const display = obj.display?.output;
  const fields = obj.json;

  let name = "";
  let description = "";
  let imageUrl = "";
  let rarity = "";

  if (display) {
    name = str(display.name);
    description = str(display.description);
    imageUrl = str(display.image_url);
    rarity = str(display.rarity);
  }
  if (fields) {
    if (!name) name = str(fields.name);
    if (!description) description = str(fields.description);
    if (!imageUrl) imageUrl = str(fields.image_url);
    if (!rarity) rarity = str(fields.rarity);
  }

  const owner =
    obj.owner.$kind === "AddressOwner" ? obj.owner.AddressOwner : "";

  return {
    id: obj.objectId,
    name,
    description,
    imageUrl,
    owner,
    type: normalizeStructTag(obj.type),
    rarity,
  };
}

export function parseBidObject(obj: ReadObject | Error): BidObject | null {
  if (obj instanceof Error) return null;
  const fields = obj.json;
  if (!fields) return null;
  // The requested type is not a field: it is the type parameter of the Bid itself.
  const [requested] = parseStructTag(obj.type).typeParams;
  if (!requested) return null;
  const requestedType = normalizeStructTag(requested);
  return {
    id: obj.objectId,
    bidder: fields.bidder as string,
    requestedType,
    offeredCount: Number(fields.offered_count),
    offeredSui: parseOfferedSui(fields.offered_sui),
    targetNftId: parseOptionalId(fields.target_nft_id),
  };
}

export async function fetchObjects(
  client: ClientWithCoreApi,
  ids: string[],
): Promise<(ReadObject | Error)[]> {
  // One request per 50 objects keeps a large collection within the node's batch limit.
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
  const pages = await Promise.all(
    chunks.map((objectIds) => client.core.getObjects({ objectIds, include: OBJECT_INCLUDE })),
  );
  return pages.flatMap((page) => page.objects);
}

export async function fetchNfts(
  client: ClientWithCoreApi,
  ids: string[],
): Promise<Map<string, Nft>> {
  const out = new Map<string, Nft>();
  if (ids.length === 0) return out;
  const objs = await fetchObjects(client, ids);
  for (const obj of objs) {
    const nft = nftFromObject(obj);
    if (nft) out.set(nft.id, nft);
  }
  return out;
}

export async function fetchOfferedNfts(
  client: ClientWithCoreApi,
  bid: BidObject,
): Promise<Nft[]> {
  const escrow: { id: string; type: string }[] = [];
  let cursor: string | null = null;
  do {
    const page: SuiClientTypes.ListDynamicFieldsResponse =
      await client.core.listDynamicFields({ parentId: bid.id, cursor });
    for (const entry of page.dynamicFields) {
      if (entry.$kind === "DynamicObject") {
        escrow.push({ id: entry.childId, type: normalizeStructTag(entry.valueType) });
      }
    }
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  // A partial read would show a smaller offer than the bid holds; failing lets the query retry.
  if (escrow.length !== bid.offeredCount) {
    throw new Error(`Bid ${bid.id} escrows ${bid.offeredCount} NFTs but ${escrow.length} were read`);
  }
  const nftMap = await fetchNfts(client, escrow.map((e) => e.id));
  // Closing a bid must deliver every escrowed NFT, so one that fails to load still gets a row.
  return escrow.map(
    ({ id, type }) =>
      nftMap.get(id) ?? { id, type, name: "", description: "", imageUrl: "", owner: "", rarity: "" },
  );
}

export function receivedSummary(entry: EnrichedBid): string {
  const [first, ...rest] = entry.offeredNfts;
  const hasSui = entry.bid.offeredSui !== "0";
  if (!first) return hasSui ? "The SUI is now in your wallet." : "The trade went through.";
  const extras = rest.length + (hasSui ? 1 : 0);
  if (extras === 0) return `${first.name} is now in your wallet.`;
  const more = rest.length > 0 ? `${rest.length} more NFT${rest.length === 1 ? "" : "s"}` : "";
  const tail = [more, hasSui ? "the SUI" : ""].filter(Boolean).join(" and ");
  return `${first.name}, ${tail} are now in your wallet.`;
}
