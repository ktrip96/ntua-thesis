import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag } from "@mysten/sui/utils";
// Two packages: the deployed barter protocol, and the checks' copy of the demo collections.
import { COLLECTIONS_ID, NETWORK, PACKAGE_ID, client, deployer as cliAddress, fund, refund } from "./lib.mjs";

// Alice offers cars for Bob's houses, so every measured bid crosses collections; the last one escrows three.
const CAR = `${COLLECTIONS_ID}::car::Car`, HOUSE = `${COLLECTIONS_ID}::house::House`, TICKET = `${COLLECTIONS_ID}::ticket::Ticket`;
const IMG = "https://images.unsplash.com/photo-1494976388531-d1058494cdd8?w=600&h=600&fit=crop";

async function largestCoin(a) { const { objects } = await client.core.listCoins({ owner: a, coinType: "0x2::sui::SUI" }); const c = objects.sort((x, y) => Number(BigInt(y.balance) - BigInt(x.balance)))[0]; return { objectId: c.objectId, version: c.version, digest: c.digest }; }
async function owned(a, type) { const { objects } = await client.core.listOwnedObjects({ owner: a, type, include: { json: true } }); return objects.map(o => o.objectId); }

const rows = [];
async function measure(label, signer, tx, into = rows) {
  const commands = tx.getData().commands.length;
  tx.setSender(signer.toSuiAddress());
  tx.setGasPayment([await largestCoin(signer.toSuiAddress())]);
  const t0 = Date.now();
  const r = await client.core.signAndExecuteTransaction({ transaction: tx, signer, include: { effects: true, events: true } });
  const execMs = Date.now() - t0;
  if (r.$kind === "FailedTransaction") throw new Error(label + ": " + r.FailedTransaction.status.error?.message);
  const digest = r.Transaction.digest;
  await client.core.waitForTransaction({ digest });
  const indexedMs = Date.now() - t0;
  const g = r.Transaction.effects.gasUsed;
  const computation = Number(g.computationCost), storage = Number(g.storageCost), rebate = Number(g.storageRebate);
  into.push({ label, commands, computation, storage, rebate, net: computation + storage - rebate, execMs, indexedMs });
  console.log(label.padEnd(26), String(computation).padStart(9), String(storage).padStart(10), String(rebate).padStart(10), String(computation + storage - rebate).padStart(11), execMs + "ms", indexedMs + "ms");
  return r.Transaction;
}
function mintTx(n, to, module = "car") { const tx = new Transaction(); const m = Array.from({ length: n }, (_, i) => tx.moveCall({ target: `${COLLECTIONS_ID}::${module}::mint`, arguments: [`Bench ${i}`, "Gas benchmark asset", IMG, "common"].map(s => tx.pure.string(s)) })); tx.transferObjects(m, to); return tx; }
// `offered` maps a Move type to the IDs escrowed of it; every measured bid requests one House.
const byType = (offered) => Object.entries(offered).filter(([, ids]) => ids.length);
function placeTx(offered, mist, target) {
  const tx = new Transaction();
  const [c] = tx.splitCoins(tx.gas, [mist]);
  const draft = tx.moveCall({ target: `${PACKAGE_ID}::barter::new`, typeArguments: [HOUSE], arguments: [c, tx.pure.option("id", target)] });
  for (const [type, ids] of byType(offered)) tx.moveCall({ target: `${PACKAGE_ID}::barter::escrow`, typeArguments: [type, HOUSE], arguments: [draft, tx.makeMoveVec({ type, elements: ids.map(id => tx.object(id)) })] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::place`, typeArguments: [HOUSE], arguments: [draft] });
  return tx;
}
// `fn` authorises the close and returns the Release; one `deliver` per escrowed type, then `finish`.
// `reject` also hands back the targeted NFT, which goes to `returnTo`; `receiptId` is deleted with a cancel.
function closeTx(fn, bid, offered, extra = () => [], { receiptId, returnTo } = {}) {
  const tx = new Transaction();
  const result = tx.moveCall({ target: `${PACKAGE_ID}::barter::${fn}`, typeArguments: [HOUSE], arguments: [tx.object(bid), ...extra(tx)] });
  const release = fn === "reject" ? result[0] : result;
  for (const [type, ids] of byType(offered)) tx.moveCall({ target: `${PACKAGE_ID}::barter::deliver`, typeArguments: [type], arguments: [release, tx.pure.vector("id", ids)] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::finish`, arguments: [release] });
  if (fn === "reject") tx.transferObjects([result[1]], returnTo);
  if (receiptId) tx.moveCall({ target: `${PACKAGE_ID}::barter::destroy_receipt`, arguments: [tx.object(receiptId)] });
  return tx;
}
// The bidder's wallet receipt of a bid; the app deletes it in the cancelling transaction.
const receiptOf = async (owner, bid) => (await client.core.listOwnedObjects({ owner, type: `${PACKAGE_ID}::barter::BidReceipt`, include: { json: true } })).objects.find(o => o.json.bid_id === bid).objectId;
const acceptTx = (bid, nftId, offered) => closeTx("accept", bid, offered, (tx) => [tx.object(nftId)]);
const bidIdOf = (t) => t.events?.find(e => e.eventType.endsWith("::BidPlaced"))?.json.bid_id;

const alice = new Ed25519Keypair(), bob = new Ed25519Keypair();
const A = alice.toSuiAddress(), B = bob.toSuiAddress();
// Each buys the other's NFT for 1 SUI in the Kiosk baseline, on top of the gas measured here.
await fund([alice, bob], 3);
for (const kp of [alice, bob]) { const tx = new Transaction(); tx.transferObjects([tx.splitCoins(tx.gas, [1n])[0]], kp.toSuiAddress()); tx.setSender(kp.toSuiAddress()); await client.core.signAndExecuteTransaction({ transaction: tx, signer: kp }); }
await new Promise(r => setTimeout(r, 1500));
console.log("label".padEnd(26), "comp".padStart(9), "storage".padStart(10), "rebate".padStart(10), "net".padStart(11));
// ONLY=kiosk repeats the Kiosk baseline alone and leaves the barter rows of the saved file as they are.
const KIOSK_ONLY = process.env.ONLY === "kiosk";
const take = (arr, n) => arr.splice(0, n);

if (!KIOSK_ONLY) {

await measure("mint x1", alice, mintTx(1, A));
await measure("mint x3", alice, mintTx(3, A));
await measure("mint x10", alice, mintTx(10, A));
// Not measured: Bob's target houses, and one house and one ticket for Alice's three-collection bid.
for (const [kp, to, n, module] of [[bob, B, 7, "house"], [alice, A, 1, "house"], [alice, A, 1, "ticket"]]) { const tx = mintTx(n, to, module); tx.setSender(to); await client.core.waitForTransaction({ digest: (await client.core.signAndExecuteTransaction({ transaction: tx, signer: kp })).Transaction.digest }); }
const bobNfts = await owned(B, HOUSE), aliceNfts = await owned(A, CAR);
// Read now: the accepted bids below hand Alice more houses.
const aliceHouse = await owned(A, HOUSE), aliceTicket = await owned(A, TICKET);
const cars = (n) => ({ [CAR]: take(aliceNfts, n) });

const o1 = {}, o2 = cars(1), o3 = cars(3), o4 = cars(3);
const p1 = bidIdOf(await measure("place: SUI only", alice, placeTx(o1, 100_000_000n, bobNfts[0])));
const p2 = bidIdOf(await measure("place: 1 NFT", alice, placeTx(o2, 0n, bobNfts[1])));
const p3 = bidIdOf(await measure("place: 3 NFTs", alice, placeTx(o3, 0n, bobNfts[2])));
const p4 = bidIdOf(await measure("place: 3 NFTs + SUI", alice, placeTx(o4, 100_000_000n, bobNfts[3])));
await measure("accept: SUI only", bob, acceptTx(p1, bobNfts[0], o1));
await measure("accept: 1 NFT", bob, acceptTx(p2, bobNfts[1], o2));
await measure("accept: 3 NFTs", bob, acceptTx(p3, bobNfts[2], o3));
await measure("accept: 3 NFTs + SUI", bob, acceptTx(p4, bobNfts[3], o4));
const o5 = cars(1);
const p5 = bidIdOf(await measure("place: 1 NFT (for reject)", alice, placeTx(o5, 0n, bobNfts[4])));
await measure("reject: 1 NFT", bob, closeTx("reject", p5, o5, (tx) => [tx.object(bobNfts[4])], { returnTo: B }));
const o6 = cars(1);
const p6 = bidIdOf(await measure("place: 1 NFT (for cancel)", alice, placeTx(o6, 0n, bobNfts[5])));
await measure("cancel: 1 NFT", alice, closeTx("cancel", p6, o6, undefined, { receiptId: await receiptOf(A, p6) }));
const o7 = { ...cars(1), [HOUSE]: aliceHouse, [TICKET]: aliceTicket };
const p7 = bidIdOf(await measure("place: 3 NFTs of 3 collections", alice, placeTx(o7, 0n, bobNfts[6])));
await measure("accept: 3 NFTs of 3 collections", bob, acceptTx(p7, bobNfts[6], o7));
}

// Baseline: the same car-for-house exchange done without barter, as two sales through the
// framework's Kiosk, with an empty transfer policy and no marketplace fee. Like a bid, each
// user's consecutive steps share one transaction, so the two sales take four transactions.
const KIOSK = "0x2::kiosk", POLICY = "0x2::transfer_policy", PRICE = 1_000_000_000n;
// A purchase needs a TransferPolicy, which only the package publisher can create: the CLI account.
async function policyFor(type, moduleName) {
  // The gRPC event filter rejects short addresses such as `0x2`, so the tag is written out in full.
  const eventType = normalizeStructTag(`${POLICY}::TransferPolicyCreated<${type}>`);
  const created = async () => (await client.core.listEvents({ filter: { eventType } })).events[0]?.json.id;
  let id = await created();
  if (id) return id;
  let publisher, cursor = null;
  do {
    const page = await client.core.listOwnedObjects({ owner: cliAddress(), type: "0x2::package::Publisher", include: { json: true }, cursor });
    publisher = page.objects.find(o => o.json.module_name === moduleName && COLLECTIONS_ID.endsWith(o.json.package.replace(/^0x/, "")));
    cursor = page.hasNextPage ? page.cursor : null;
  } while (!publisher && cursor);
  if (!publisher) throw new Error(`the CLI account holds no Publisher for ${moduleName} of ${COLLECTIONS_ID}; it must be the account that published them`);
  execFileSync("sui", ["client", "--client.env", NETWORK, "call", "--package", "0x2", "--module", "transfer_policy", "--function", "default", "--type-args", type, "--args", publisher.objectId, "--gas-budget", "50000000"], { stdio: "ignore" });
  for (let i = 0; i < 40 && !(id = await created()); i++) await new Promise(r => setTimeout(r, 300));
  return id;
}
async function kioskOf(a) { const { objects } = await client.core.listOwnedObjects({ owner: a, type: `${KIOSK}::KioskOwnerCap`, include: { json: true } }); return { cap: objects[0].objectId, kiosk: objects[0].json.for }; }
// The steps below add their commands to a transaction, so one user's consecutive steps can share it.
const newKiosk = (tx) => { const [kiosk, cap] = tx.moveCall({ target: `${KIOSK}::new` }); return { kiosk, cap }; };
const openKiosk = (tx, k, owner) => { tx.moveCall({ target: "0x2::transfer::public_share_object", typeArguments: [`${KIOSK}::Kiosk`], arguments: [k.kiosk] }); tx.transferObjects([k.cap], owner); };
const mine = (tx, k) => ({ kiosk: tx.object(k.kiosk), cap: tx.object(k.cap) });
const list = (tx, k, type, nft) => tx.moveCall({ target: `${KIOSK}::place_and_list`, typeArguments: [type], arguments: [k.kiosk, k.cap, tx.object(nft), tx.pure.u64(PRICE)] });
function purchase(tx, seller, type, nft, policy, buyer) { const [payment] = tx.splitCoins(tx.gas, [PRICE]); const [item, request] = tx.moveCall({ target: `${KIOSK}::purchase`, typeArguments: [type], arguments: [tx.object(seller.kiosk), tx.pure.id(nft), payment] }); tx.moveCall({ target: `${POLICY}::confirm_request`, typeArguments: [type], arguments: [tx.object(policy), request] }); tx.transferObjects([item], buyer); }
function withdraw(tx, k, to) { const [proceeds] = tx.moveCall({ target: `${KIOSK}::withdraw`, arguments: [k.kiosk, k.cap, tx.pure.option("u64", null)] }); tx.transferObjects([proceeds], to); }
const build = (steps) => { const tx = new Transaction(); steps(tx); return tx; };

const kioskRows = [];
const carPolicy = await policyFor(CAR, "car"), housePolicy = await policyFor(HOUSE, "house");
// Two cars and two houses of their own, so the baseline does not depend on what the bids above left.
for (const [kp, to, module] of [[alice, A, "car"], [bob, B, "house"]]) { const tx = mintTx(2, to, module); tx.setSender(to); await client.core.waitForTransaction({ digest: (await client.core.signAndExecuteTransaction({ transaction: tx, signer: kp })).Transaction.digest }); }
const kioskCars = (await owned(A, CAR)).slice(0, 2), kioskHouses = (await owned(B, HOUSE)).slice(0, 2);
const swapped = async (id) => (await client.core.getObject({ objectId: id })).object.owner.AddressOwner;

// First exchange: neither user has a Kiosk yet, so each creates one in their first transaction.
let [car, house] = [kioskCars[0], kioskHouses[0]];
await measure("kiosk: create + list car (Alice)", alice, build(tx => { const k = newKiosk(tx); list(tx, k, CAR, car); openKiosk(tx, k, A); }), kioskRows);
const aliceKiosk = await kioskOf(A);
await measure("kiosk: create + purchase car + list house (Bob)", bob, build(tx => { const k = newKiosk(tx); purchase(tx, aliceKiosk, CAR, car, carPolicy, B); list(tx, k, HOUSE, house); openKiosk(tx, k, B); }), kioskRows);
const bobKiosk = await kioskOf(B);
await measure("kiosk: purchase house + withdraw (Alice)", alice, build(tx => { purchase(tx, bobKiosk, HOUSE, house, housePolicy, A); withdraw(tx, mine(tx, aliceKiosk), A); }), kioskRows);
await measure("kiosk: withdraw (Bob)", bob, build(tx => withdraw(tx, mine(tx, bobKiosk), B)), kioskRows);
if ((await swapped(car)) !== B || (await swapped(house)) !== A) throw new Error("kiosk baseline did not exchange the two NFTs");

// Second exchange: the same steps for users who already have a Kiosk.
[car, house] = [kioskCars[1], kioskHouses[1]];
await measure("kiosk (existing): list car (Alice)", alice, build(tx => list(tx, mine(tx, aliceKiosk), CAR, car)), kioskRows);
await measure("kiosk (existing): purchase car + list house (Bob)", bob, build(tx => { purchase(tx, aliceKiosk, CAR, car, carPolicy, B); list(tx, mine(tx, bobKiosk), HOUSE, house); }), kioskRows);
await measure("kiosk (existing): purchase house + withdraw (Alice)", alice, build(tx => { purchase(tx, bobKiosk, HOUSE, house, housePolicy, A); withdraw(tx, mine(tx, aliceKiosk), A); }), kioskRows);
await measure("kiosk (existing): withdraw (Bob)", bob, build(tx => withdraw(tx, mine(tx, bobKiosk), B)), kioskRows);
if ((await swapped(car)) !== B || (await swapped(house)) !== A) throw new Error("kiosk baseline did not exchange the two NFTs");

const savedPath = new URL("../../Thesis/latex/figures/gas-measurements.json", import.meta.url).pathname;
if (KIOSK_ONLY) {
  writeFileSync(savedPath, JSON.stringify({ ...JSON.parse(readFileSync(savedPath, "utf8")), kioskBaseline: kioskRows }, null, 2));
  console.log("saved the Kiosk baseline");
  await refund();
  process.exit(0);
}
const keep = rows.filter(r => !r.label.includes("(for "));
const idx = keep.map(r => r.indexedMs);
const out = { network: NETWORK, referenceGasPrice: (await client.core.getReferenceGasPrice()).referenceGasPrice ?? "1000", avgIndexedMs: Math.round(idx.reduce((a, b) => a + b, 0) / idx.length), minIndexedMs: Math.min(...idx), maxIndexedMs: Math.max(...idx), avgExecMs: Math.round(keep.reduce((a, r) => a + r.execMs, 0) / keep.length), rows: keep, kioskBaseline: kioskRows };
writeFileSync(savedPath, JSON.stringify(out, null, 2));
console.log("saved; avg exec", out.avgExecMs, "ms, avg indexed", out.avgIndexedMs, "ms");
await refund();
