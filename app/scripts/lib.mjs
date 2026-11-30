import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";

export const NETWORK = "testnet";
export const GRPC_URL = "https://fullnode.testnet.sui.io:443";

// Each package records its own testnet publication: the barter protocol at the repo root,
// the demo collections in collections/.
const publication = (toml) => readFileSync(new URL(toml, import.meta.url), "utf8").split(/^\[/m).find((b) => b.startsWith(`published.${NETWORK}]`));
const publishedAt = (block) => block?.match(/published-at = "(0x[0-9a-f]+)"/)?.[1];
const barterPublication = publication("../../Published.toml");

// The UpgradeCap created when the protocol was published; scripts/deploy.sh destroys it right after.
export const UPGRADE_CAP = barterPublication?.match(/upgrade-capability = "(0x[0-9a-f]+)"/)?.[1];
// The same for the deployed collections, whichever copy of them the run mints into.
export const COLLECTIONS_UPGRADE_CAP = publication("../../collections/Published.toml")?.match(/upgrade-capability = "(0x[0-9a-f]+)"/)?.[1];

export const PACKAGE_ID = process.env.PACKAGE_ID ?? publishedAt(barterPublication);
// The checks mint into their own copy of the demo collections, so that nothing they create
// shows up in the app. COLLECTIONS=app selects the deployed collections, COLLECTIONS=fresh a
// copy published for this run alone; scripts/test-collections.sh explains why.
export const COLLECTIONS_ID = process.env.COLLECTIONS_ID ?? (process.env.COLLECTIONS === "app"
  ? publishedAt(publication("../../collections/Published.toml"))
  : execFileSync("bash", [fileURLToPath(new URL("../../scripts/test-collections.sh", import.meta.url)), ...(process.env.COLLECTIONS === "fresh" ? ["--fresh"] : [])], { stdio: ["ignore", "pipe", "inherit"] }).toString().trim());
if (!PACKAGE_ID || !COLLECTIONS_ID) throw new Error("no testnet publication on record; deploy with scripts/deploy.sh first");
export const CAR = `${COLLECTIONS_ID}::car::Car`;
export const HOUSE = `${COLLECTIONS_ID}::house::House`;
export const TICKET = `${COLLECTIONS_ID}::ticket::Ticket`;
// Each collection is its own Move type, keyed here by the dApp's collection id.
export const TYPES = { car: CAR, house: HOUSE, tickets: TICKET };
export const COIN = "0x2::coin::Coin<0x2::sui::SUI>";
export const BID_PLACED = `${PACKAGE_ID}::barter::BidPlaced`;
export const BID_RECEIPT = `${PACKAGE_ID}::barter::BidReceipt`;
export const BID_NOTICE = `${PACKAGE_ID}::barter::BidNotice`;

// The public full node refuses a client that sends it too many requests at once (HTTP 429).
// A refused request is sent again after a pause; a signed transaction sent twice still runs once.
let refused = 0;
export const refusedRequests = () => refused;
// `onRequest` is called once per request, however many times it had to be sent.
export function makeClient({ onRequest } = {}) {
  const patientFetch = async (input, init) => {
    onRequest?.();
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(input, init);
      if (![429, 502, 503, 504].includes(response.status) || attempt === 12) return response;
      refused++;
      // Jitter keeps the requests that were refused together from coming back together.
      await sleep(400 * attempt + Math.random() * 1000);
    }
  };
  return new SuiGrpcClient({ network: NETWORK, baseUrl: GRPC_URL, fetch: patientFetch });
}
export const client = makeClient();
export const THESIS_FIGURES = new URL("../../Thesis/latex/figures/", import.meta.url).pathname;
export const SHOT_DIR = new URL("../../.verify-shots/", import.meta.url).pathname;

const U = "?w=600&h=600&fit=crop";
export const CATALOG = {
  "Common Sedan": ["A reliable everyday sedan.", `https://images.unsplash.com/photo-1494976388531-d1058494cdd8${U}`, "car", "common"],
  "Uncommon Coupe": ["A sleek coupe for the discerning driver.", `https://images.unsplash.com/photo-1503376780353-7e6692767b70${U}`, "car", "uncommon"],
  "Rare Supercar": ["A one-of-a-kind supercar.", `https://images.unsplash.com/photo-1492144534655-ae79c964c9d7${U}`, "car", "rare"],
  "Common Cottage": ["A cozy starter cottage.", `https://images.unsplash.com/photo-1568605114967-8130f3a36994${U}`, "house", "common"],
  "Uncommon Townhouse": ["A spacious townhouse in a great neighborhood.", `https://images.unsplash.com/photo-1564013799919-ab600027ffc6${U}`, "house", "uncommon"],
  "Rare Mansion": ["A sprawling luxury mansion.", `https://images.unsplash.com/photo-1613490493576-7fde63acd811${U}`, "house", "rare"],
  "Common Movie Ticket": ["Admission for one to a regular screening.", `https://images.unsplash.com/photo-1499364615650-ec38552f4f34${U}`, "tickets", "common"],
  "Uncommon Concert Ticket": ["General admission to a sold-out show.", `https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3${U}`, "tickets", "uncommon"],
  "Rare VIP Festival Pass": ["Backstage VIP access to a multi-day festival.", `https://images.unsplash.com/photo-1507676184212-d03ab07a01bf${U}`, "tickets", "rare"],
};
export const IMG = { car: CATALOG["Common Sedan"][1], house: CATALOG["Common Cottage"][1], tickets: CATALOG["Common Movie Ticket"][1] };

export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const balance = async (address) => BigInt((await client.core.getBalance({ owner: address })).balance.balance);

// A connection to the public full node drops now and then. Only such transport failures are
// retried; a transaction is built and signed once, so sending it again cannot run it twice.
const TRANSIENT = /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|Too Many Requests/i;
export async function retry(request, attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    try { return await request(); }
    catch (e) { if (attempt === attempts || !TRANSIENT.test(String(e?.message ?? e))) throw e; await sleep(500 * attempt + Math.random() * 1000); }
  }
}

// Runs `job` over `items` with at most `limit` in flight, to stay within what the public node accepts.
export async function pool(items, limit, job) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await job(items[i], i); }
  }));
  return results;
}

export async function exec(signer, txOrPromise, { noWait = false } = {}) {
  const tx = await txOrPromise;
  tx.setSenderIfNotSet(signer.toSuiAddress());
  const bytes = await retry(() => tx.build({ client }));
  const { signature } = await signer.signTransaction(bytes);
  const r = await retry(() => client.core.executeTransaction({ transaction: bytes, signatures: [signature], include: { effects: true, events: true } }));
  if (r.$kind === "FailedTransaction") throw new Error("FailedTransaction: " + (r.FailedTransaction.status.error?.message ?? JSON.stringify(r.FailedTransaction.status)));
  if (!noWait) await retry(() => client.core.waitForTransaction({ digest: r.Transaction.digest }));
  return r.Transaction;
}

// Testnet has no faucet a script can lean on, so the sui CLI's active address pays: it tops up a
// throwaway bank account, the bank funds the accounts of the run, and `refund` returns the rest.
const MIST_PER_SUI = 1_000_000_000n;
const BANK_TOP_UP = 20n * MIST_PER_SUI;
const bank = new Ed25519Keypair();
const funded = [];
// The keys of the run's throwaway accounts stay on disk until `refund` has swept them, so a run
// that is cut short can still return its SUI: `npm run refund`.
const RUN_DIR = fileURLToPath(new URL("../.run-accounts/", import.meta.url));
const runFile = `${RUN_DIR}${Date.now()}-${process.pid}.json`;
function remember(keypairs) {
  funded.push(...keypairs);
  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(runFile, JSON.stringify(funded.map((kp) => kp.getSecretKey())));
}
let cliAddress;
export const deployer = () => (cliAddress ??= execFileSync("sui", ["client", "active-address"]).toString().trim());
// One bank transaction at a time: two at once would spend the same gas coin.
let bankQueue = Promise.resolve();

// Gives `sui` SUI to each account. `refund` later sweeps the ones given as keypairs; a bare
// address, such as a browser wallet's, keeps what it does not spend.
export function fund(recipients, sui = 2) {
  const accounts = [recipients].flat();
  const mist = BigInt(Math.round(sui * 1e9));
  const job = async () => {
    if (!funded.length) remember([bank]);
    for (let i = 0; i < accounts.length; i += 200) {
      const batch = accounts.slice(i, i + 200);
      const need = mist * BigInt(batch.length) + MIST_PER_SUI / 10n;
      const held = await balance(bank.toSuiAddress());
      if (held < need) {
        const topUp = need - held > BANK_TOP_UP ? need - held : BANK_TOP_UP;
        log(`bank: ${Number(topUp) / 1e9} SUI from the CLI address ${short(deployer())}`);
        execFileSync("sui", ["client", "--client.env", NETWORK, "ptb", "--split-coins", "gas", `[${topUp}]`, "--assign", "coins", "--transfer-objects", "[coins.0]", `@${bank.toSuiAddress()}`], { stdio: ["ignore", "ignore", "inherit"] });
        for (let tries = 0; (await balance(bank.toSuiAddress())) < need; tries++) { if (tries === 60) throw new Error("the bank account was not funded"); await sleep(500); }
      }
      const tx = new Transaction();
      const coins = tx.splitCoins(tx.gas, batch.map(() => mist));
      batch.forEach((account, j) => tx.transferObjects([coins[j]], typeof account === "string" ? account : account.toSuiAddress()));
      // Remembered before they are paid: a crash right after the transfer must not strand them.
      remember(batch.filter((account) => typeof account !== "string"));
      await exec(bank, tx);
    }
  };
  return (bankQueue = bankQueue.then(job, job));
}

// Sends what `keypairs` hold to the CLI address and returns how many could not be swept.
async function sweep(keypairs) {
  let failed = 0;
  await pool(keypairs, 16, async (kp) => {
    try {
      // Below 0.01 SUI the transfer costs about as much as it returns.
      if ((await balance(kp.toSuiAddress())) < MIST_PER_SUI / 100n) return;
      const tx = new Transaction();
      tx.transferObjects([tx.gas], deployer());
      await exec(kp, tx);
    } catch { failed++; }
  });
  return failed;
}

// Sends what the accounts of this run still hold back to the CLI address. Call it last.
// It reports a failure instead of throwing, so that it never hides the error of the run itself.
export async function refund() {
  try {
    await bankQueue.catch(() => {});
    const before = await balance(deployer());
    const failed = await sweep(funded);
    if (!failed && existsSync(runFile)) rmSync(runFile);
    log(`refund: ${(Number((await balance(deployer())) - before) / 1e9).toFixed(3)} SUI back to the CLI address${failed ? `, ${failed} accounts could not be swept; run npm run refund` : ""}`);
  } catch (e) { log("refund failed, run npm run refund:", String(e?.message ?? e).slice(0, 160)); }
}

// Sweeps the accounts of earlier runs that ended before their own refund.
export async function refundLeftovers() {
  const files = existsSync(RUN_DIR) ? readdirSync(RUN_DIR).filter((name) => name.endsWith(".json")) : [];
  const before = await balance(deployer());
  for (const name of files) {
    const keypairs = JSON.parse(readFileSync(RUN_DIR + name, "utf8")).map((secretKey) => Ed25519Keypair.fromSecretKey(secretKey));
    if (!(await sweep(keypairs))) rmSync(RUN_DIR + name);
  }
  log(`refund: ${files.length} interrupted run(s), ${(Number((await balance(deployer())) - before) / 1e9).toFixed(3)} SUI back to the CLI address`);
}

export async function owned(address) {
  const out = [];
  for (const type of Object.values(TYPES)) {
    let cursor = null;
    do {
      const page = await client.core.listOwnedObjects({ owner: address, type, include: { json: true }, cursor });
      out.push(...page.objects.map((o) => ({ id: o.objectId, name: o.json?.name, type })));
      cursor = page.hasNextPage ? page.cursor : null;
    } while (cursor);
  }
  return out;
}

export const typeOf = async (id) => normalizeStructTag((await client.core.getObject({ objectId: id })).object.type);
// The requested collection is the type parameter of the `Bid<Requested>` object.
export const bidType = async (bidId) => normalizeStructTag(parseStructTag(await typeOf(bidId)).typeParams[0]);
// A bid's escrow, one { id, type } per NFT: its dynamic object fields. The offered types live only here.
export async function escrowOf(bidId) {
  const out = [];
  let cursor = null;
  do {
    const page = await client.core.listDynamicFields({ parentId: bidId, cursor });
    for (const f of page.dynamicFields) if (f.$kind === "DynamicObject") out.push({ id: f.childId, type: normalizeStructTag(f.valueType) });
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return out;
}
const idsByType = (nfts) => { const m = new Map(); for (const { id, type } of nfts) m.set(type, [...(m.get(type) ?? []), id]); return [...m]; };

export const ownerOf = async (id) => { const o = await client.core.getObject({ objectId: id }); return o.object.owner.AddressOwner ?? o.object.owner.$kind; };
export const bidExists = async (id) => { try { return !!(await client.core.getObject({ objectId: id })).object; } catch { return false; } };
export const bidIdOf = (t) => t.events?.find((e) => e.eventType.endsWith("::BidPlaced"))?.json.bid_id;

// Names outside the catalog are minted into `fallback`, the collection id of a test asset.
export function mintTx(specs, recipient, fallback = "car") {
  const tx = new Transaction();
  const minted = specs.map((spec) => {
    const [name, description, image, collection, rarity] = typeof spec === "string"
      ? [spec, ...(CATALOG[spec] ?? ["Verification asset", IMG[fallback], fallback, "common"])]
      : spec;
    const module = TYPES[collection].split("::").slice(0, 2).join("::");
    return tx.moveCall({ target: `${module}::mint`, arguments: [name, description, image, rarity].map((s) => tx.pure.string(s)) });
  });
  tx.transferObjects(minted, recipient);
  return tx;
}

export async function mint(kp, specs, fallback) {
  const before = new Set((await owned(kp.toSuiAddress())).map((o) => o.id));
  await exec(kp, mintTx(specs, kp.toSuiAddress(), fallback));
  const fresh = (await owned(kp.toSuiAddress())).filter((o) => !before.has(o.id));
  const used = new Set();
  return Object.fromEntries(specs.map((spec) => {
    const name = typeof spec === "string" ? spec : spec[0];
    const hit = fresh.find((o) => o.name === name && !used.has(o.id));
    used.add(hit?.id);
    return [name, hit?.id];
  }));
}

// One PTB: `new`, one `escrow` per offered type, `place`. An untargeted bid must name `requestedType`.
export async function placeTx(offeredIds, mist, targetId, { requestedType } = {}) {
  requestedType ??= targetId ? await typeOf(targetId) : undefined;
  if (!requestedType) throw new Error("an untargeted bid needs requestedType");
  // An entry may already be { id, type }, which saves one read per NFT in large offers.
  const offered = await Promise.all(offeredIds.map(async (o) => (typeof o === "string" ? { id: o, type: await typeOf(o) } : o)));
  const tx = new Transaction();
  const [coin] = tx.splitCoins(tx.gas, [mist]);
  const draft = tx.moveCall({ target: `${PACKAGE_ID}::barter::new`, typeArguments: [requestedType], arguments: [coin, tx.pure.option("id", targetId)] });
  for (const [type, ids] of idsByType(offered)) tx.moveCall({ target: `${PACKAGE_ID}::barter::escrow`, typeArguments: [type, requestedType], arguments: [draft, tx.makeMoveVec({ type, elements: ids.map((id) => tx.object(id)) })] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::place`, typeArguments: [requestedType], arguments: [draft] });
  return tx;
}

export async function place(kp, offeredIds, mist, targetId, opts) {
  return bidIdOf(await exec(kp, placeTx(offeredIds, mist, targetId, opts)));
}

// Closes a `Release` inside `tx`: one `deliver` per escrowed type, then `finish`.
export function settle(tx, release, escrow) {
  for (const [type, ids] of idsByType(escrow)) tx.moveCall({ target: `${PACKAGE_ID}::barter::deliver`, typeArguments: [type], arguments: [release, tx.pure.vector("id", ids)] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::finish`, arguments: [release] });
}

// `requestedType` and `escrow` default to the bid's own; pass them to build a call for a bid that may be gone by then.
export async function acceptTx(bidId, nftId, { requestedType, escrow } = {}) {
  requestedType ??= await bidType(bidId);
  escrow ??= await escrowOf(bidId);
  const tx = new Transaction();
  settle(tx, tx.moveCall({ target: `${PACKAGE_ID}::barter::accept`, typeArguments: [requestedType], arguments: [tx.object(bidId), tx.object(nftId)] }), escrow);
  return tx;
}

// With `receiptId`, the bidder's receipt of the bid is deleted in the same transaction.
export async function cancelTx(bidId, { requestedType, escrow, receiptId } = {}) {
  requestedType ??= await bidType(bidId);
  escrow ??= await escrowOf(bidId);
  const tx = new Transaction();
  settle(tx, tx.moveCall({ target: `${PACKAGE_ID}::barter::cancel`, typeArguments: [requestedType], arguments: [tx.object(bidId)] }), escrow);
  if (receiptId) tx.moveCall({ target: `${PACKAGE_ID}::barter::destroy_receipt`, arguments: [tx.object(receiptId)] });
  return tx;
}

// `reject` takes the targeted NFT by value and hands it back; the PTB returns it to its owner.
export async function rejectTx(bidId, nftId, { requestedType, escrow } = {}) {
  requestedType ??= await bidType(bidId);
  escrow ??= await escrowOf(bidId);
  const tx = new Transaction();
  const [release, nft] = tx.moveCall({ target: `${PACKAGE_ID}::barter::reject`, typeArguments: [requestedType], arguments: [tx.object(bidId), tx.object(nftId)] });
  settle(tx, release, escrow);
  tx.transferObjects([nft], await ownerOf(nftId));
  return tx;
}

// The receipts in a wallet, one per bid its owner placed: { id, bidId }. No event history is read.
export async function receiptsOf(address) {
  const out = [];
  let cursor = null;
  do {
    const page = await client.core.listOwnedObjects({ owner: address, type: BID_RECEIPT, include: { json: true }, cursor });
    out.push(...page.objects.map((o) => ({ id: o.objectId, bidId: o.json.bid_id })));
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return out;
}

// The notices at an NFT's own address, one per bid ever placed on it: { id, bidId }. They stay with the NFT across owners.
export async function noticesOn(nftId) {
  const out = [];
  let cursor = null;
  do {
    const page = await client.core.listOwnedObjects({ owner: nftId, type: BID_NOTICE, include: { json: true }, cursor });
    out.push(...page.objects.map((o) => ({ id: o.objectId, bidId: o.json.bid_id })));
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return out;
}

// The live bids on an NFT, found through its notices. No event history is read.
export async function incomingBidIdsOn(nftId) {
  const live = [];
  for (const { bidId } of await noticesOn(nftId)) if (await bidExists(bidId)) live.push(bidId);
  return live;
}

export async function liveBidIdsOf(address) {
  const live = [];
  for (const { bidId } of await receiptsOf(address)) if (await bidExists(bidId)) live.push(bidId);
  return live;
}
