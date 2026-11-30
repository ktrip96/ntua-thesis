import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { CAR, COIN, COLLECTIONS_ID, COLLECTIONS_UPGRADE_CAP, HOUSE, PACKAGE_ID, TICKET, UPGRADE_CAP, acceptTx, balance, bidExists, bidIdOf, bidType, cancelTx, client, escrowOf, exec, fund, incomingBidIdsOn, liveBidIdsOf, mint, mintTx, noticesOn, owned, ownerOf, place, placeTx, receiptsOf, refund, rejectTx, settle } from "./lib.mjs";

const results = [];
const scenario = async (name, fn) => {
  try { const note = await fn(); results.push({ name, ok: true, note: note ?? "" }); }
  catch (e) { results.push({ name, ok: false, note: String(e.message ?? e).slice(0, 300) }); }
};
const assert = (cond, msg) => { if (!cond) throw new Error("assertion failed: " + msg); };
// A Move abort arrives structured: the `#[error(code = N)]` of the constant and its name.
const expectAbort = (err, code) => {
  const abort = err.executionError?.MoveAbort?.cleverError;
  if (abort?.errorCode !== code) throw new Error(`expected abort ${code}, got: ${String(err.message ?? err).slice(0, 200)}`);
  return `aborted with code ${code} (${abort.constantName}) as expected`;
};

const alice = new Ed25519Keypair(), bob = new Ed25519Keypair(), carol = new Ed25519Keypair();
const A = alice.toSuiAddress(), B = bob.toSuiAddress(), C = carol.toSuiAddress();
await Promise.all([fund(alice, 5), fund([bob, carol], 2)]);
// Alice holds cars, Bob houses and Carol tickets, so the bids below cross collections;
// Carol's one house (C3) lets her race Bob for a bid that asks for a house.
const a = await mint(alice, ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"], "car");
const b = await mint(bob, ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"], "house");
const c = { ...(await mint(carol, ["C1", "C2", "C4"], "tickets")), ...(await mint(carol, ["C3"], "house")) };

await scenario("place: NFTs only, targeted", async () => {
  const id = await place(alice, [a.A1, a.A2], 0n, b.B1);
  assert((await ownerOf(a.A1)) !== A, "A1 left alice's wallet");
  const o = await client.core.getObject({ objectId: id, include: { json: true } });
  assert(o.object.owner.$kind === "Shared", "bid is shared");
  assert(o.object.json.offered_count === "2", "offered_count 2");
  await exec(alice, cancelTx(id));
  assert((await ownerOf(a.A1)) === A && (await ownerOf(a.A2)) === A, "both back after cancel");
  return "escrowed as DOFs, shared object, cancel returns both";
});
await scenario("place: SUI only", async () => {
  const id = await place(alice, [], 1_000_000_000n, b.B1);
  const o = await client.core.getObject({ objectId: id, include: { json: true } });
  assert(o.object.json.offered_sui === "1000000000", "offered_sui 1 SUI");
  const before = await balance(A);
  await exec(alice, cancelTx(id));
  assert((await balance(A)) - before > 990_000_000n && !(await bidExists(id)), "the SUI came back and the bid is gone");
  return "1 SUI escrowed, returned on cancel";
});
await scenario("place: NFTs + SUI", async () => {
  const id = await place(alice, [a.A3], 500_000_000n, b.B1);
  const o = await client.core.getObject({ objectId: id, include: { json: true } });
  assert(o.object.json.offered_count === "1" && o.object.json.offered_sui === "500000000", "one NFT and 0.5 SUI in the same bid");
  assert((await ownerOf(a.A3)) !== A, "A3 left alice's wallet");
  const before = await balance(A);
  await exec(alice, cancelTx(id));
  assert((await ownerOf(a.A3)) === A && (await balance(A)) - before > 490_000_000n, "the NFT and the SUI came back");
  return "1 NFT and 0.5 SUI escrowed together, both returned on cancel";
});
await scenario("place: nothing offered -> EEmptyBid (2)", async () => {
  try { await place(alice, [], 0n, b.B1); throw new Error("should have aborted"); } catch (e) { return expectAbort(e, 2); }
});
await scenario("untargeted bid: anyone with an NFT of type R can accept", async () => {
  const id = await place(alice, [a.A3], 0n, null, { requestedType: TICKET });
  await exec(carol, acceptTx(id, c.C1));
  assert((await ownerOf(a.A3)) === C, "carol got A3");
  assert((await ownerOf(c.C1)) === A, "alice got C1");
  assert(!(await bidExists(id)), "bid deleted");
  return "carol accepted with C1; swap atomic; bid deleted";
});
await scenario("accept: correct target, SUI goes to acceptor", async () => {
  const before = await balance(B);
  const id = await place(alice, [a.A4], 2_000_000_000n, b.B1);
  const t = await exec(bob, acceptTx(id, b.B1));
  const after = await balance(B);
  assert((await ownerOf(a.A4)) === B && (await ownerOf(b.B1)) === A, "NFTs swapped");
  assert(after - before > 1_900_000_000n, `bob net +${after - before} MIST`);
  assert(t.events.find((e) => e.eventType.endsWith("::BidAccepted"))?.json.nft_id === b.B1, "BidAccepted names the NFT that was given");
  return `swap + 2 SUI payout; bob net ${(Number(after - before) / 1e9).toFixed(4)} SUI`;
});
await scenario("accept: wrong NFT for targeted bid -> ENotTargetNft (1)", async () => {
  const id = await place(alice, [a.A5], 0n, b.B2);
  try { await exec(bob, acceptTx(id, b.B3)); throw new Error("should have aborted"); } catch (e) { const r = expectAbort(e, 1); await exec(alice, cancelTx(id)); return r; }
});
await scenario("conflicting bids: two bids on B4, accept one, the other follows the NFT", async () => {
  const bid1 = await place(alice, [a.A6], 0n, b.B4);
  const bid2 = await place(carol, [c.C2], 0n, b.B4);
  await exec(bob, acceptTx(bid1, b.B4));
  assert((await ownerOf(b.B4)) === A, "B4 now alice's");
  let rejectBlocked = false, acceptBlocked = false;
  try { await exec(bob, rejectTx(bid2, b.B4)); } catch { rejectBlocked = true; }
  try { await exec(bob, acceptTx(bid2, b.B4)); } catch { acceptBlocked = true; }
  assert(rejectBlocked && acceptBlocked, "bob can neither reject nor accept bid2 any more");
  await exec(alice, acceptTx(bid2, b.B4));
  assert((await ownerOf(b.B4)) === C && (await ownerOf(c.C2)) === A, "alice accepted carol's bid with B4");
  return "bid2 stayed valid; old owner blocked; new owner accepted it";
});
await scenario("accept on an already-consumed bid fails", async () => {
  const id = await place(alice, [a.A7], 0n, b.B5);
  const seen = { requestedType: await bidType(id), escrow: await escrowOf(id) };
  await exec(bob, acceptTx(id, b.B5, seen));
  try { await exec(bob, acceptTx(id, b.B5, seen)); throw new Error("should have failed"); } catch (e) { assert(!/should have/.test(e.message), "second accept rejected"); return "second accept rejected: " + e.message.slice(0, 90); }
});
await scenario("cancel by non-bidder -> ENotBidder (0); by bidder ok", async () => {
  const id = await place(alice, [a.A8], 300_000_000n, b.B6);
  let r;
  try { await exec(bob, cancelTx(id)); throw new Error("should have aborted"); } catch (e) { r = expectAbort(e, 0); }
  const before = await balance(A);
  await exec(alice, cancelTx(id));
  assert((await ownerOf(a.A8)) === A, "A8 back");
  assert((await balance(A)) - before > 250_000_000n, "0.3 SUI returned (minus gas)");
  return r + "; bidder cancel returned NFT and SUI";
});
await scenario("reject by target owner returns assets; wrong NFT -> ENotTargetNftOwner (4)", async () => {
  const id = await place(alice, [a.A8], 200_000_000n, b.B6);
  let r;
  try { await exec(bob, rejectTx(id, b.B7)); throw new Error("should have aborted"); } catch (e) { r = expectAbort(e, 4); }
  const before = await balance(A);
  const t = await exec(bob, rejectTx(id, b.B6));
  assert((await ownerOf(a.A8)) === A, "A8 back to alice");
  assert((await balance(A)) - before >= 200_000_000n, "0.2 SUI back to alice");
  assert(t.events.some((e) => e.eventType.endsWith("::BidRejected")), "BidRejected emitted");
  return r + "; reject returned NFT and SUI to bidder";
});
await scenario("reject on untargeted bid -> EBidNotTargeted (3)", async () => {
  const id = await place(alice, [a.A8], 0n, null, { requestedType: HOUSE });
  try { await exec(bob, rejectTx(id, b.B6)); throw new Error("should have aborted"); } catch (e) { const r = expectAbort(e, 3); await exec(alice, cancelTx(id)); return r; }
});
await scenario("race: bob and carol accept the same untargeted bid simultaneously -> exactly one wins", async () => {
  const id = await place(alice, [a.A8], 0n, null, { requestedType: HOUSE });
  const seen = { requestedType: await bidType(id), escrow: await escrowOf(id) };
  const [rb, rc] = await Promise.allSettled([exec(bob, acceptTx(id, b.B7, seen)), exec(carol, acceptTx(id, c.C3, seen))]);
  const wins = [rb, rc].filter((r) => r.status === "fulfilled").length;
  assert(wins === 1, `exactly one success, got ${wins}`);
  assert(!(await bidExists(id)), "bid gone");
  const loser = [rb, rc].find((r) => r.status === "rejected");
  return `${rb.status === "fulfilled" ? "bob" : "carol"} won; loser failed with: ${loser.reason.message.slice(0, 80)}`;
});
await scenario("race: the bidder cancels while the owner accepts -> exactly one of the two terminal states", async () => {
  const offered = (await mint(alice, ["R1"])).R1, target = (await mint(bob, ["R2"], "house")).R2;
  const id = await place(alice, [offered], 0n, target);
  const cancel = await cancelTx(id), accept = await acceptTx(id, target);
  const [cancelled, accepted] = await Promise.allSettled([exec(alice, cancel), exec(bob, accept)]);
  assert((cancelled.status === "fulfilled") !== (accepted.status === "fulfilled"), "exactly one of cancel and accept succeeds");
  assert(!(await bidExists(id)), "bid gone");
  const offeredOwner = await ownerOf(offered), targetOwner = await ownerOf(target);
  if (accepted.status === "fulfilled") assert(offeredOwner === B && targetOwner === A, "accept won: both NFTs changed hands");
  else assert(offeredOwner === A && targetOwner === B, "cancel won: both NFTs stayed with their owners");
  return `${accepted.status === "fulfilled" ? "accept" : "cancel"} won; no mixed outcome`;
});
await scenario("target NFT locked in another bid: bid cannot be accepted until the target is released", async () => {
  const bobBid = await place(bob, [b.B8], 0n, null, { requestedType: CAR });
  const aliceBid = await place(alice, [a.A9], 0n, b.B8);
  let blocked = false;
  try { await exec(bob, acceptTx(aliceBid, b.B8)); } catch { blocked = true; }
  assert(blocked, "bob cannot use escrowed B8");
  await exec(bob, cancelTx(bobBid));
  await exec(bob, acceptTx(aliceBid, b.B8));
  assert((await ownerOf(a.A9)) === B, "after release, accept works");
  return "stuck while escrowed, works after bob cancelled his own bid";
});
await scenario("bidder accepts their own bid (self-trade) is allowed and harmless", async () => {
  const other = (await owned(A)).find((o) => o.id !== a.A10);
  const id = await place(alice, [a.A10], 100_000_000n, null, { requestedType: other.type });
  await exec(alice, acceptTx(id, other.id));
  assert((await ownerOf(a.A10)) === A && (await ownerOf(other.id)) === A, "everything back with alice");
  return "allowed; all assets and SUI end up back with alice";
});
await scenario("limit: an open bid matches type, not value. A Bid<Coin<SUI>> is satisfied by a coin worth 0", async () => {
  const fresh = await mint(alice, ["X1"]);
  const id = await place(alice, [fresh.X1], 0n, null, { requestedType: COIN });
  const tx = new Transaction();
  const [coin] = tx.splitCoins(tx.gas, [0n]);
  settle(tx, tx.moveCall({ target: `${PACKAGE_ID}::barter::accept`, typeArguments: [COIN], arguments: [tx.object(id), coin] }), await escrowOf(id));
  const before = await balance(A);
  await exec(bob, tx);
  assert((await ownerOf(fresh.X1)) === B, "bob got the NFT");
  assert((await balance(A)) === before, "alice received a coin worth nothing");
  return "the generics accept any key + store type, but for a type whose value is not its identity the acceptor chooses what to give";
});
await scenario("a Bid<House> cannot be accepted with a Ticket: the VM rejects the other collection", async () => {
  const fresh = await mint(alice, ["X2"]);
  const id = await place(alice, [fresh.X2], 0n, null, { requestedType: HOUSE });
  try { await exec(carol, acceptTx(id, c.C4, { requestedType: TICKET })); throw new Error("should have failed"); }
  catch (e) { assert(!/should have|correct sender/.test(e.message), "failure is about types: " + e.message.slice(0, 120)); await exec(alice, cancelTx(id)); return "rejected: " + e.message.slice(0, 120); }
});

// A bid whose escrow spans collections: Dana offers a car, a house, a ticket and SUI for one of Bob's houses.
const dana = new Ed25519Keypair(), D = dana.toSuiAddress();
await fund(dana, 3);
const d = { ...(await mint(dana, ["D1", "D2", "D3", "D4", "D5"], "car")), ...(await mint(dana, ["D6", "D7"], "house")), ...(await mint(dana, ["D8", "D9"], "tickets")) };
const e = await mint(bob, ["E1", "E2", "E3", "E4", "E5"], "house");
const typesOf = (escrow) => [...new Set(escrow.map((n) => n.type))].sort();
const draftTx = (requestedType, targetId) => {
  const tx = new Transaction();
  const [coin] = tx.splitCoins(tx.gas, [0n]);
  const draft = tx.moveCall({ target: `${PACKAGE_ID}::barter::new`, typeArguments: [requestedType], arguments: [coin, tx.pure.option("id", targetId)] });
  return { tx, draft };
};

await scenario("place + accept: a car, a house, a ticket and SUI for one house, each in a single transaction", async () => {
  const placed = await exec(dana, placeTx([d.D1, d.D6, d.D8], 1_000_000_000n, e.E1));
  const id = placed.events.find((ev) => ev.eventType.endsWith("::BidPlaced")).json.bid_id;
  const escrowed = placed.events.filter((ev) => ev.eventType.endsWith("::NftsEscrowed"));
  assert(escrowed.length === 3, `one NftsEscrowed per collection, got ${escrowed.length}`);
  const bid = await client.core.getObject({ objectId: id, include: { json: true } });
  assert(bid.object.owner.$kind === "Shared" && bid.object.json.offered_count === "3", "shared bid holding 3 NFTs");
  const escrow = await escrowOf(id);
  assert(typesOf(escrow).join() === [CAR, HOUSE, TICKET].sort().join(), "escrow spans the three collections");
  const before = await balance(B);
  await exec(bob, acceptTx(id, e.E1));
  for (const nft of [d.D1, d.D6, d.D8]) assert((await ownerOf(nft)) === B, "every escrowed NFT went to bob");
  assert((await ownerOf(e.E1)) === D, "the house went to dana");
  assert((await balance(B)) - before > 900_000_000n, "the escrowed SUI went to bob");
  assert(!(await bidExists(id)), "bid deleted");
  return "3 collections + 1 SUI escrowed by one transaction and swapped by one transaction";
});
await scenario("cancel + reject: an escrow of two collections returns whole to the bidder", async () => {
  const first = await place(dana, [d.D2, d.D7], 0n, e.E2);
  await exec(dana, cancelTx(first));
  assert((await ownerOf(d.D2)) === D && (await ownerOf(d.D7)) === D, "cancel returned the car and the house");
  const second = await place(dana, [d.D2, d.D9], 300_000_000n, e.E2);
  const before = await balance(D);
  await exec(bob, rejectTx(second, e.E2));
  assert((await ownerOf(d.D2)) === D && (await ownerOf(d.D9)) === D, "reject returned the car and the ticket to dana, not to bob");
  assert((await balance(D)) - before === 300_000_000n, "reject returned the SUI to dana");
  return "both closed whole; the rejecting owner received nothing";
});
await scenario("a draft that is never placed cannot leave its transaction", async () => {
  const { tx, draft } = draftTx(HOUSE, e.E3);
  tx.moveCall({ target: `${PACKAGE_ID}::barter::escrow`, typeArguments: [CAR, HOUSE], arguments: [draft, tx.makeMoveVec({ type: CAR, elements: [tx.object(d.D3)] })] });
  try { await exec(dana, tx); throw new Error("should have failed"); }
  catch (err) { assert(/UnusedValueWithoutDrop/.test(err.message), "rejected for the unused draft: " + err.message.slice(0, 120)); }
  assert((await ownerOf(d.D3)) === D, "the car never left dana");
  return "rejected with UnusedValueWithoutDrop; nothing moved";
});
await scenario("a placed bid cannot grow: escrow takes a draft, not a bid", async () => {
  const id = await place(dana, [d.D3], 0n, e.E3);
  const tx = new Transaction();
  tx.moveCall({ target: `${PACKAGE_ID}::barter::escrow`, typeArguments: [CAR, HOUSE], arguments: [tx.object(id), tx.makeMoveVec({ type: CAR, elements: [tx.object(d.D4)] })] });
  try { await exec(dana, tx); throw new Error("should have failed"); }
  catch (err) { assert(!/should have/.test(err.message), "escrow on a placed bid rejected"); }
  assert((await ownerOf(d.D4)) === D && (await escrowOf(id)).length === 1, "the bid still escrows exactly one NFT");
  await exec(dana, cancelTx(id));
  return "rejected by the VM; the bid kept its one NFT";
});
await scenario("accept without finish fails; accept delivering 2 of 3 -> EEscrowNotEmpty (5)", async () => {
  const id = await place(dana, [d.D3, d.D4, d.D7], 0n, e.E3);
  const requestedType = await bidType(id), escrow = await escrowOf(id);
  const accept = (tx) => tx.moveCall({ target: `${PACKAGE_ID}::barter::accept`, typeArguments: [requestedType], arguments: [tx.object(id), tx.object(e.E3)] });
  const noFinish = new Transaction();
  accept(noFinish);
  let first;
  try { await exec(bob, noFinish); throw new Error("should have failed"); }
  catch (err) { assert(/UnusedValueWithoutDrop/.test(err.message), "rejected for the unused release: " + err.message.slice(0, 120)); first = "no finish: UnusedValueWithoutDrop"; }
  const partial = new Transaction();
  settle(partial, accept(partial), escrow.filter((n) => n.type === CAR));
  let second;
  try { await exec(bob, partial); throw new Error("should have aborted"); } catch (err) { second = expectAbort(err, 5); }
  assert((await ownerOf(e.E3)) === B && (await escrowOf(id)).length === 3, "nothing moved: bob keeps the house, the bid keeps 3 NFTs");
  await exec(dana, cancelTx(id));
  return `${first}; 2 of 3: ${second}`;
});
await scenario("deliver with the wrong type aborts in the framework and moves nothing", async () => {
  const id = await place(dana, [d.D3], 0n, e.E4);
  const escrow = (await escrowOf(id)).map((n) => ({ ...n, type: TICKET }));
  let note;
  try { await exec(dana, cancelTx(id, { escrow })); throw new Error("should have aborted"); }
  catch (err) {
    const abort = err.executionError?.MoveAbort;
    assert(abort?.location?.module === "dynamic_field" && abort.abortCode === "2", "EFieldTypeMismatch from dynamic_field: " + err.message.slice(0, 120));
    note = "aborted in dynamic_field with code 2 (EFieldTypeMismatch)";
  }
  assert((await escrowOf(id)).length === 1, "the car is still escrowed");
  await exec(dana, cancelTx(id));
  return note;
});

await scenario("the owner finds incoming bids from notices on the NFT, and they follow it to a new owner", async () => {
  const target = (await mint(bob, ["N1"], "house")).N1;
  assert((await noticesOn(target)).length === 0, "a fresh NFT carries no notice");
  const id = await place(dana, [d.D3], 0n, target);
  assert((await incomingBidIdsOn(target)).join() === id, "the bid is found through the notice at the NFT's address");
  const give = new Transaction();
  give.transferObjects([give.object(target)], C);
  await exec(bob, give);
  assert((await incomingBidIdsOn(target)).join() === id, "the notice is still found after the NFT changed owner");
  await exec(carol, acceptTx(id, target));
  assert((await ownerOf(d.D3)) === C && (await ownerOf(target)) === D, "carol, the new owner, accepted");
  assert((await noticesOn(target)).length === 1 && (await incomingBidIdsOn(target)).length === 0, "the notice outlives the bid; no live bid remains");
  const open = await place(dana, [d.D4], 0n, null, { requestedType: HOUSE });
  assert((await noticesOn(target)).length === 1, "an untargeted bid leaves no notice");
  await exec(dana, cancelTx(open));
  return "listed by the NFT's ID with no event read; survived a transfer; outlives its bid";
});
await scenario("reject needs the NFT itself: a frozen target lets nobody reject", async () => {
  const frozen = (await mint(bob, ["F1"], "house")).F1;
  const id = await place(dana, [d.D4], 0n, frozen);
  const freeze = new Transaction();
  freeze.moveCall({ target: "0x2::transfer::public_freeze_object", typeArguments: [HOUSE], arguments: [freeze.object(frozen)] });
  await exec(bob, freeze);
  const requestedType = await bidType(id), escrow = await escrowOf(id);
  const attempt = new Transaction();
  const [release, nft] = attempt.moveCall({ target: `${PACKAGE_ID}::barter::reject`, typeArguments: [requestedType], arguments: [attempt.object(id), attempt.object(frozen)] });
  settle(attempt, release, escrow);
  attempt.transferObjects([nft], C);
  try { await exec(carol, attempt); throw new Error("should have failed"); }
  catch (err) { assert(!/should have/.test(err.message), "a third party cannot reject with the frozen NFT"); }
  assert(await bidExists(id), "the bid is still open");
  await exec(dana, cancelTx(id));
  assert((await ownerOf(d.D4)) === D, "dana cancelled and has the car back");
  return "an immutable object cannot be passed by value, so only an owner can reject";
});
await scenario("escrow with no NFTs -> ENoNftsToEscrow (7)", async () => {
  const { tx, draft } = draftTx(HOUSE, e.E5);
  tx.moveCall({ target: `${PACKAGE_ID}::barter::escrow`, typeArguments: [CAR, HOUSE], arguments: [draft, tx.makeMoveVec({ type: CAR, elements: [] })] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::place`, typeArguments: [HOUSE], arguments: [draft] });
  try { await exec(dana, tx); throw new Error("should have aborted"); } catch (err) { return expectAbort(err, 7); }
});
await scenario("a bid of the maximum size, 400 NFTs, is placed and cancelled, each in one transaction; 401 -> ETooManyOfferedNfts (6)", async () => {
  const eve = new Ed25519Keypair(), E = eve.toSuiAddress();
  // 401 NFTs and a 400-NFT escrow lock about 2 SUI of storage between them.
  await fund(eve, 8);
  await exec(eve, mintTx(Array.from({ length: 401 }, (_, i) => `Max ${i}`), E));
  const cars = (await owned(E)).map((o) => ({ id: o.id, type: o.type }));
  assert(cars.length === 401, `401 cars minted, got ${cars.length}`);
  let over;
  try { await exec(eve, placeTx(cars, 0n, e.E5)); throw new Error("should have aborted"); } catch (err) { over = expectAbort(err, 6); }
  const id = bidIdOf(await exec(eve, placeTx(cars.slice(0, 400), 0n, e.E5)));
  assert((await escrowOf(id)).length === 400, "400 NFTs escrowed");
  await exec(eve, cancelTx(id));
  assert((await owned(E)).length === 401 && !(await bidExists(id)), "all 400 came back in one transaction");
  return `400 placed and released on chain; 401: ${over}`;
});
await scenario("the bidder finds their bids from receipts in the wallet, with no event history", async () => {
  const before = (await receiptsOf(D)).length;
  const id = await place(dana, [d.D5], 0n, e.E5);
  const receipt = (await receiptsOf(D)).find((r) => r.bidId === id);
  assert(receipt, "placing the bid put its receipt in dana's wallet");
  assert((await liveBidIdsOf(D)).includes(id), "the bid is found through the receipt");
  await exec(dana, cancelTx(id, { receiptId: receipt.id }));
  assert((await receiptsOf(D)).length === before, "cancel deleted the receipt in the same transaction");
  const again = await place(dana, [d.D5], 0n, e.E5);
  const stale = (await receiptsOf(D)).find((r) => r.bidId === again);
  await exec(bob, rejectTx(again, e.E5));
  assert((await receiptsOf(D)).some((r) => r.id === stale.id) && !(await liveBidIdsOf(D)).includes(again), "after bob's reject the receipt remains but points to no live bid");
  const tx = new Transaction();
  tx.moveCall({ target: `${PACKAGE_ID}::barter::destroy_receipt`, arguments: [tx.object(stale.id)] });
  await exec(dana, tx);
  assert((await receiptsOf(D)).length === before, "dana deleted the stale receipt");
  return "receipt on place, deleted on cancel, deletable after someone else closes the bid";
});
await scenario("the collections are a different package than the protocol, which never names them", async () => {
  assert(COLLECTIONS_ID !== PACKAGE_ID, "two package IDs");
  assert(CAR.startsWith(COLLECTIONS_ID) && !CAR.startsWith(PACKAGE_ID), "Car is defined by the collections package");
  return `protocol ${PACKAGE_ID.slice(0, 10)}…, collections ${COLLECTIONS_ID.slice(0, 10)}…; every scenario above traded across the two`;
});

await scenario("the packages are immutable: the UpgradeCaps created at publish time no longer exist", async () => {
  assert(UPGRADE_CAP && COLLECTIONS_UPGRADE_CAP, "each Published.toml records the upgrade capability of its testnet publication");
  assert(!(await bidExists(UPGRADE_CAP)), "the protocol's UpgradeCap still exists; publish with scripts/deploy.sh");
  assert(!(await bidExists(COLLECTIONS_UPGRADE_CAP)), "the deployed collections' UpgradeCap still exists; publish with scripts/deploy.sh");
  return "no account can publish an upgraded version of the protocol or of the deployed collections";
});

await refund();
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.note ? "\n        " + r.note : ""}`);
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
