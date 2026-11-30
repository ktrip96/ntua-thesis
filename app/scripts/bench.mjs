import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";
// Two packages: the deployed barter protocol, and the checks' copy of the demo collections.
import { COLLECTIONS_ID, PACKAGE_ID, fund, makeClient, pool, refund, refusedRequests, retry } from "./lib.mjs";

// Bidders hold cars and owners hold houses, so every bid is a cross-collection Bid<Car, House>.
const CAR = `${COLLECTIONS_ID}::car::Car`, HOUSE = `${COLLECTIONS_ID}::house::House`, TICKET = `${COLLECTIONS_ID}::ticket::Ticket`;
const BID_NOTICE = `${PACKAGE_ID}::barter::BidNotice`;
// Counting the requests a query sends to the node gives it a cost that does not depend on the network.
let nodeRequests = 0;
const client = makeClient({ onRequest: () => nodeRequests++ });
const IMG = "https://images.unsplash.com/photo-1494976388531-d1058494cdd8?w=600&h=600&fit=crop";
const OUT = new URL("../../Thesis/latex/figures/benchmarks.json", import.meta.url).pathname;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2); };
// `node bench.mjs [experiment ...]` re-runs only the named experiments and keeps the other results.
const EXPERIMENTS = ["discovery", "bidSize", "mintBatch", "throughput", "contention"];
const selected = process.argv.slice(2).length ? process.argv.slice(2) : EXPERIMENTS;
const results = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
results.note = "Sui testnet through the public full node, gRPC client, reference gas price 1000";

// Built and signed once, so a transaction can be sent again without running twice.
async function prepare(kp, tx) {
  tx.setSenderIfNotSet(kp.toSuiAddress());
  const bytes = await retry(() => tx.build({ client }));
  return { bytes, signature: (await kp.signTransaction(bytes)).signature };
}
async function exec(kp, tx, opts = {}) {
  const t0 = Date.now();
  const { bytes, signature } = tx instanceof Transaction ? await prepare(kp, tx) : tx;
  const r = await retry(() => client.core.executeTransaction({ transaction: bytes, signatures: [signature], include: { effects: true, events: true } }));
  const execMs = Date.now() - t0;
  if (r.$kind === "FailedTransaction") { const e = new Error(r.FailedTransaction.status.error?.message ?? "failed"); e.failed = true; throw e; }
  if (!opts.noWait) await retry(() => client.core.waitForTransaction({ digest: r.Transaction.digest }));
  const g = r.Transaction.effects.gasUsed;
  return { tx: r.Transaction, execMs, totalMs: Date.now() - t0, computation: Number(g.computationCost), storage: Number(g.storageCost), rebate: Number(g.storageRebate), net: Number(g.computationCost) + Number(g.storageCost) - Number(g.storageRebate) };
}
async function owned(a, type) { const out = []; let cursor = null; do { const p = await client.core.listOwnedObjects({ owner: a, type, cursor }); out.push(...p.objects.map(o => o.objectId)); cursor = p.hasNextPage ? p.cursor : null; } while (cursor); return out; }
function mintTx(n, to, module = "car") { const tx = new Transaction(); const m = Array.from({ length: n }, (_, i) => tx.moveCall({ target: `${COLLECTIONS_ID}::${module}::mint`, arguments: [`Bench ${i}`, "Stress-test asset", IMG, "common"].map(s => tx.pure.string(s)) })); tx.transferObjects(m, to); return tx; }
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
function closeTx(fn, bid, offered, extra = () => []) {
  const tx = new Transaction();
  const release = tx.moveCall({ target: `${PACKAGE_ID}::barter::${fn}`, typeArguments: [HOUSE], arguments: [tx.object(bid), ...extra(tx)] });
  for (const [type, ids] of byType(offered)) tx.moveCall({ target: `${PACKAGE_ID}::barter::deliver`, typeArguments: [type], arguments: [release, tx.pure.vector("id", ids)] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::finish`, arguments: [release] });
  return tx;
}
const acceptTx = (bid, nftId, offered) => closeTx("accept", bid, offered, (tx) => [tx.object(nftId)]);
const bidIdOf = (t) => t.events.find(e => e.eventType.endsWith("::BidPlaced")).json.bid_id;

// Every amount below is what the account needs on testnet with some margin; `refund` returns the rest.
// Accounts that work at the same time outside the timed sections.
const SETUP_IN_FLIGHT = 16;
async function fanOut(n, suiEach) {
  const kps = Array.from({ length: n }, () => new Ed25519Keypair());
  await fund(kps, suiEach);
  return kps;
}

async function bidSize() {
  results.bidSize = [];
  const [alice] = await fanOut(1, 10), [bob] = await fanOut(1, 1);
  for (const n of [1, 5, 10, 25, 50, 100, 250, 400]) {
   try {
    const target = (await (async () => { await exec(bob, mintTx(1, bob.toSuiAddress(), "house")); return (await owned(bob.toSuiAddress(), HOUSE)).at(-1); })());
    await exec(alice, mintTx(n, alice.toSuiAddress()));
    const ids = (await owned(alice.toSuiAddress(), CAR)).slice(0, n);
    const p = await exec(alice, placeTx({ [CAR]: ids }, 0n, target));
    const bid = bidIdOf(p.tx);
    const a = await exec(bob, acceptTx(bid, target, { [CAR]: ids }));
    results.bidSize.push({ n, place: { computation: p.computation, storage: p.storage, rebate: p.rebate, net: p.net, execMs: p.execMs }, accept: { computation: a.computation, storage: a.storage, rebate: a.rebate, net: a.net, execMs: a.execMs } });
    log(`bidSize n=${n}: place comp ${p.computation} net ${p.net} ${p.execMs}ms | accept comp ${a.computation} net ${a.net} ${a.execMs}ms`);
   } catch (e) { results.bidSize.push({ n, error: String(e.message).slice(0, 200) }); log(`bidSize n=${n}: FAILED ${String(e.message).slice(0, 160)}`); }
  }
}

async function mintBatch() {
  results.mintBatch = [];
  const [minter] = await fanOut(1, 2);
  for (const n of [1, 10, 50, 100, 200]) {
    const r = await exec(minter, mintTx(n, minter.toSuiAddress()));
    results.mintBatch.push({ n, computation: r.computation, storage: r.storage, rebate: r.rebate, net: r.net, perNft: Math.round(r.net / n), execMs: r.execMs });
    log(`mint x${n}: comp ${r.computation} net ${r.net} (${Math.round(r.net / n)}/NFT) ${r.execMs}ms`);
  }
}

async function throughput() {
  const N = 100;
  const bidders = await fanOut(N, 0.1), owners = await fanOut(N, 0.1);
  await pool([...bidders.map(kp => [kp, "car"]), ...owners.map(kp => [kp, "house"])], SETUP_IN_FLIGHT, ([kp, module]) => exec(kp, mintTx(1, kp.toSuiAddress(), module)));
  await sleep(1500);
  const bNft = await pool(bidders, SETUP_IN_FLIGHT, kp => owned(kp.toSuiAddress(), CAR).then(x => x[0]));
  const oNft = await pool(owners, SETUP_IN_FLIGHT, kp => owned(kp.toSuiAddress(), HOUSE).then(x => x[0]));
  // Building a transaction takes several reads, so the N transactions are built and signed at a
  // bounded rate; what is timed is the N signed transactions sent to the network at once.
  const placeTxs = await pool(bidders, SETUP_IN_FLIGHT, (kp, i) => prepare(kp, placeTx({ [CAR]: [bNft[i]] }, 0n, oNft[i])));
  const refusedBefore = refusedRequests();
  let t0 = Date.now();
  const placed = await Promise.allSettled(bidders.map((kp, i) => exec(kp, placeTxs[i], { noWait: true })));
  const placeWall = Date.now() - t0;
  const okPlace = placed.filter(r => r.status === "fulfilled");
  // Pair `i` keeps its own car and house, also when another pair's placement failed.
  const open = placed.flatMap((r, i) => r.status === "fulfilled" ? [{ bid: bidIdOf(r.value.tx), i }] : []);
  await sleep(3000);
  const acceptTxs = await pool(open, SETUP_IN_FLIGHT, ({ bid, i }) => prepare(owners[i], acceptTx(bid, oNft[i], { [CAR]: [bNft[i]] })));
  t0 = Date.now();
  const accepted = await Promise.allSettled(open.map(({ i }, k) => exec(owners[i], acceptTxs[k], { noWait: true })));
  const acceptWall = Date.now() - t0;
  const okAccept = accepted.filter(r => r.status === "fulfilled");
  results.throughput = {
    n: N,
    place: { ok: okPlace.length, failed: placed.length - okPlace.length, wallMs: placeWall, tps: +(okPlace.length / (placeWall / 1000)).toFixed(1), medianExecMs: median(okPlace.map(r => r.value.execMs)), maxExecMs: Math.max(...okPlace.map(r => r.value.execMs)) },
    accept: { ok: okAccept.length, failed: accepted.length - okAccept.length, wallMs: acceptWall, tps: +(okAccept.length / (acceptWall / 1000)).toFixed(1), medianExecMs: median(okAccept.map(r => r.value.execMs)), maxExecMs: Math.max(...okAccept.map(r => r.value.execMs)) },
    failures: [...placed, ...accepted].filter(r => r.status === "rejected").map(r => String(r.reason.message).slice(0, 80)).slice(0, 5),
    refusedAndResent: refusedRequests() - refusedBefore,
  };
  log("throughput:", JSON.stringify(results.throughput));
}

async function contention() {
  results.contention = [];
  const alice = (await fanOut(1, 1))[0];
  for (const k of [2, 5, 10, 20]) {
    const racers = await fanOut(k, 0.1);
    await Promise.all(racers.map(kp => exec(kp, mintTx(1, kp.toSuiAddress(), "house"))));
    await sleep(1200);
    const nfts = await Promise.all(racers.map(kp => owned(kp.toSuiAddress(), HOUSE).then(x => x[0])));
    const rounds = 3; let wins = 0, losses = 0, anomalies = 0; const errs = {};
    for (let r = 0; r < rounds; r++) {
      await exec(alice, mintTx(1, alice.toSuiAddress()));
      const mine = (await owned(alice.toSuiAddress(), CAR)).at(-1);
      const bid = bidIdOf((await exec(alice, placeTx({ [CAR]: [mine] }, 0n, null))).tx);
      const res = await Promise.allSettled(racers.map((kp, i) => exec(kp, acceptTx(bid, nfts[i], { [CAR]: [mine] }), { noWait: true })));
      const w = res.filter(x => x.status === "fulfilled").length;
      wins += w; losses += res.length - w; if (w !== 1) anomalies++;
      for (const x of res) if (x.status === "rejected") { const key = String(x.reason.message).replace(/0x[0-9a-f]+/g, "<id>").slice(0, 70); errs[key] = (errs[key] ?? 0) + 1; }
      const winner = res.findIndex(x => x.status === "fulfilled");
      if (winner >= 0) { await client.core.waitForTransaction({ digest: res[winner].value.tx.digest }); await sleep(300); await exec(racers[winner], mintTx(1, racers[winner].toSuiAddress(), "house")); nfts[winner] = (await owned(racers[winner].toSuiAddress(), HOUSE))[0]; }
    }
    results.contention.push({ k, rounds, winsPerRound: wins / rounds, totalLosses: losses, anomalies, errors: errs });
    log(`contention k=${k}: wins/round ${wins / rounds}, anomalies ${anomalies}, errors ${JSON.stringify(errs)}`);
  }
}

// The app's incoming-bids query (hooks/useReceivedBids.ts), step for step, with its node requests counted:
// the viewer's NFTs, the bid notices at each NFT's address, the bids they point to, and their escrows.
async function receivedQuery(address) {
  const include = { json: true, display: true };
  const before0 = nodeRequests, t0 = performance.now();
  const listOwned = async (owner, type, inc) => { const out = []; let cursor = null; do { const page = await client.core.listOwnedObjects({ owner, type, include: inc, cursor }); out.push(...page.objects); cursor = page.hasNextPage ? page.cursor : null; } while (cursor); return out; };
  const nfts = (await Promise.all([CAR, HOUSE, TICKET].map(type => listOwned(address, type, include)))).flat();
  const types = new Map(nfts.map(n => [n.objectId, normalizeStructTag(n.type)]));
  const notices = (await Promise.all(nfts.map(n => listOwned(n.objectId, BID_NOTICE, { json: true })))).flat();
  const ids = [...new Set(notices.map(n => n.json.bid_id))];
  const objects = ids.length ? (await client.core.getObjects({ objectIds: ids, include })).objects : [];
  const bids = objects.filter(o => !(o instanceof Error) && o?.json);
  const mine = bids.filter(o => types.get(o.json.target_nft_id) === normalizeStructTag(parseStructTag(o.type).typeParams[0]) && o.json.bidder !== address);
  await Promise.all(mine.map(async (o) => {
    const children = []; let cursor = null;
    do { const page = await client.core.listDynamicFields({ parentId: o.objectId, cursor }); children.push(...page.dynamicFields.filter(f => f.$kind === "DynamicObject").map(f => f.childId)); cursor = page.hasNextPage ? page.cursor : null; } while (cursor);
    if (children.length) await client.core.getObjects({ objectIds: children, include });
  }));
  return { ms: performance.now() - t0, requests: nodeRequests - before0, notices: notices.length, received: mine.length };
}

// Least-squares fit y = c + a * events + b * active over the measured points.
function fitPlane(points, key) {
  const rows = points.map(p => [1, p.events, p.active]), ys = points.map(p => p[key]);
  const m = [0, 1, 2].map(i => [...[0, 1, 2].map(j => rows.reduce((s, r) => s + r[i] * r[j], 0)), rows.reduce((s, r, k) => s + r[i] * ys[k], 0)]);
  for (let c = 0; c < 3; c++) { const piv = m.slice(c).reduce((best, r, k) => Math.abs(r[c]) > Math.abs(m[best][c]) ? c + k : best, c); [m[c], m[piv]] = [m[piv], m[c]]; for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; } }
  const [c0, perEvent, perActive] = m.map((r, i) => r[3] / r[i]);
  const mean = ys.reduce((s, y) => s + y, 0) / ys.length;
  const r2 = 1 - ys.reduce((s, y, k) => s + (y - (c0 + perEvent * rows[k][1] + perActive * rows[k][2])) ** 2, 0) / ys.reduce((s, y) => s + (y - mean) ** 2, 0);
  return { constant: +c0.toFixed(3), perThousandEvents: +(perEvent * 1000).toFixed(3), perThousandActive: +(perActive * 1000).toFixed(3), r2: +r2.toFixed(4) };
}

// A marketplace-shaped history: 50 bidders spread their bids over 200 houses of 50 other owners,
// while the measured user keeps exactly five incoming bids. History and active bids are varied
// separately: first only active bids grow, then they are cancelled at a fixed history, then the
// history grows at a fixed number of active bids.
async function discovery() {
  const REPS = 7, HOLDERS = 50, HOUSES_EACH = 4, BIDDERS = 50, VIEWER_BIDS = 5, refusedAtStart = refusedRequests();
  const [viewer] = await fanOut(1, 0.2), V = viewer.toSuiAddress();
  // A bidder keeps up to 40 bids open at once and signs about 160 transactions.
  const holders = await fanOut(HOLDERS, 0.1), bidders = await fanOut(BIDDERS, 1.5);
  await exec(viewer, mintTx(VIEWER_BIDS, V, "house"));
  await pool(holders, SETUP_IN_FLIGHT, kp => exec(kp, mintTx(HOUSES_EACH, kp.toSuiAddress(), "house")));
  const viewerHouses = await owned(V, HOUSE);
  const targets = (await pool(holders, SETUP_IN_FLIGHT, kp => owned(kp.toSuiAddress(), HOUSE))).flat();
  // `history` counts every bid placed on this package during the run; the query itself reads no history.
  let history = 0;

  const live = bidders.map(() => []);
  const tally = { submitted: 0, failed: 0, errors: {} };
  // A failed transaction left no effects, so only that step is repeated; every failure is counted.
  const attempt = async (send) => { for (let tries = 1; ; tries++) { tally.submitted++; try { return await send(); } catch (e) { tally.failed++; const key = String(e.message).replace(/0x[0-9a-f]+/g, "<id>").replace(/Digest \S+/g, "Digest <digest>").replace(/\d+/g, "N").slice(0, 160); tally.errors[key] = (tally.errors[key] ?? 0) + 1; if (tries === 5) throw e; await sleep(400); } } };
  // Each bidder signs one transaction at a time and waits for it; SETUP_IN_FLIGHT bidders work at once.
  const perBidder = (n, job) => pool(bidders, SETUP_IN_FLIGHT, async (kp, i) => { for (let k = Math.floor(n / BIDDERS) + (i < n % BIDDERS ? 1 : 0); k > 0; k--) await job(kp, i); });
  let nextTarget = 0;
  const placeOne = async (kp, i) => { const target = targets[nextTarget++ % targets.length]; live[i].push(bidIdOf((await attempt(() => exec(kp, placeTx({}, 1_000_000n, target)))).tx)); history++; };
  const cancelOne = async (kp, i) => { const bid = live[i].pop(); await attempt(() => exec(kp, closeTx("cancel", bid, {}))); };

  const points = [];
  const point = async (series) => {
    await receivedQuery(V);
    const runs = []; for (let i = 0; i < REPS; i++) runs.push(await receivedQuery(V));
    const last = runs.at(-1);
    points.push({ series, events: history, active: active(), notices: last.notices, received: last.received, requests: last.requests, medianMs: +median(runs.map(r => r.ms)).toFixed(1), minMs: +Math.min(...runs.map(r => r.ms)).toFixed(1), maxMs: +Math.max(...runs.map(r => r.ms)).toFixed(1) });
    log(`discovery [${series}]: events ${history}, active ${active()}, notices read ${last.notices}, received ${last.received}, requests ${last.requests}, median ${points.at(-1).medianMs}ms`);
  };
  const active = () => live.reduce((s, l) => s + l.length, 0) + VIEWER_BIDS;

  // The viewer's own five incoming bids stay active throughout and are never cancelled.
  await Promise.all(viewerHouses.map((house, i) => attempt(() => exec(bidders[i], placeTx({}, 1_000_000n, house)))));
  history += VIEWER_BIDS;
  await point("start");
  for (const target of [250, 500, 1000, 2000]) { await perBidder(target - active(), placeOne); await point("active grows"); }
  for (const target of [1000, 500, VIEWER_BIDS]) { await perBidder(active() - target, cancelOne); await point("history fixed"); }
  for (const history of [3000, 4000]) { await perBidder(history - points.at(-1).events, async (kp, i) => { await placeOne(kp, i); await cancelOne(kp, i); }); await point("history grows"); }

  results.discovery = { refusedAndResent: refusedRequests() - refusedAtStart, reps: REPS, holders: HOLDERS, targets: targets.length, bidders: BIDDERS, viewerBids: VIEWER_BIDS, transactions: tally, points, fit: { requests: fitPlane(points, "requests"), ms: fitPlane(points, "medianMs") } };
  log("discovery tally", JSON.stringify(tally), "fit", JSON.stringify(results.discovery.fit));
}

const run = { bidSize, mintBatch, throughput, contention, discovery };
for (const name of selected) if (!run[name]) throw new Error(`unknown experiment ${name}`);
try {
  for (const name of selected) { await run[name](); writeFileSync(OUT, JSON.stringify(results, null, 2)); log("saved", name, "to", OUT); }
} finally {
  await refund();
}
