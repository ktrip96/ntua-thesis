import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";

// The flows count and name the cards they see, so they need a marketplace of their own: a fresh
// copy of the collections (lib.mjs publishes it on load) and a dev server that shows that copy.
process.env.COLLECTIONS = "fresh";
const lib = await import("./lib.mjs");
const { SHOT_DIR, IMG, acceptTx, balance, bidExists, cancelTx, client, exec, fund, liveBidIdsOf, mint, owned, ownerOf, placeTx, refund, rejectTx, bidIdOf, sleep } = lib;

let server;
async function startApp(port = 5199) {
  const url = `http://localhost:${port}`;
  server = spawn("npx", ["vite", "--port", String(port), "--strictPort"], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, VITE_COLLECTIONS_PACKAGE_ID: lib.COLLECTIONS_ID }, stdio: "ignore" });
  for (let tries = 0; tries < 60; tries++) { if (await fetch(url).then((r) => r.ok, () => false)) return url; await sleep(500); }
  throw new Error("the dev server did not start on " + url);
}
// APP_URL names an app that is already running and already shows this run's collections.
const APP = process.env.APP_URL ?? (await startApp());

const OUT = SHOT_DIR;
mkdirSync(OUT, { recursive: true });
const results = [];
const findings = [];
let page;
const errors = [];
const scenario = async (name, fn) => {
  try { const note = await fn(); results.push({ name, ok: true, note: note ?? "" }); console.log("PASS", name, note ? "— " + note : ""); }
  catch (e) { results.push({ name, ok: false, note: String(e.message ?? e).slice(0, 400) }); console.log("FAIL", name, "—", String(e.message ?? e).slice(0, 400)); await page?.screenshot({ path: `${OUT}/FAIL-${results.length}.png` }).catch(() => {}); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const sdkBid = async (kp, ids, mist, target) => bidIdOf(await exec(kp, placeTx(ids, mist, target)));

const bob = new Ed25519Keypair(), carol = new Ed25519Keypair();
const B = bob.toSuiAddress(), C = carol.toSuiAddress();
await fund([bob, carol], 2);
const spec = (name, collection, rarity) => [name, `${name} description`, IMG[collection], collection, rarity];
const b = await mint(bob, [spec("Bob Sedan", "car", "common"), spec("Bob Coupe", "car", "uncommon"), spec("Bob Supercar", "car", "rare"), spec("Bob Cottage", "house", "common"), spec("Bob Mansion", "house", "rare"), spec("Bob Ticket", "tickets", "common")]);
const c = await mint(carol, [spec("Carol Pass", "tickets", "rare"), spec("Carol Townhouse", "house", "uncommon"), spec("Carol Sedan", "car", "common")]);

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
// The lists load from the public node over several round trips, whose time varies, so the flows
// wait for the page's requests to go quiet instead of pausing for a fixed time.
await ctx.addInitScript(() => {
  let pending = 0, quietSince = Date.now();
  const nativeFetch = window.fetch;
  window.fetch = (...args) => { pending++; return nativeFetch(...args).finally(() => { pending--; quietSince = Date.now(); }); };
  window.__quietFor = () => (pending > 0 ? 0 : Date.now() - quietSince);
});
page = await ctx.newPage();
page.on("pageerror", (e) => errors.push("PAGEERROR " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/slush|favicon|ERR_FAILED|ERR_NAME_NOT_RESOLVED/i.test(m.text())) errors.push("CONSOLE " + m.text().slice(0, 200)); });
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });
const quiet = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => window.__quietFor() > 700, null, { timeout: 45000, polling: 100 }); };
const nav = async (name) => { await page.locator("header nav:visible").first().getByRole("link", { name, exact: true }).click(); await quiet(); };
const toastWait = async (re, timeout = 60000) => { const t = page.getByText(re).first(); await t.waitFor({ timeout }); return t; };
const toastsGone = () => page.waitForTimeout(4000);
const balanceText = () => page.getByTitle(/Balance on/).textContent();
const openCollection = async (label) => { await nav("Marketplace"); await page.getByRole("link", { name: new RegExp(label, "i") }).first().click(); await quiet(); };
const cardFor = (name) => page.locator("div.surface", { has: page.getByText(name, { exact: true }) }).first();
const bidCard = (text) => page.locator("div.surface", { has: page.getByText(text) }).first();
const expandCard = async (text) => { const card = bidCard(text); await card.waitFor({ timeout: 30000 }); const header = card.locator("[role=button][aria-expanded]"); if ((await header.getAttribute("aria-expanded")) !== "true") await header.click(); await page.waitForTimeout(300); return card; };
const settleQueries = quiet;

await scenario("U0 disconnected: gates and marketplace browsing", async () => {
  await page.goto(APP + "/", { waitUntil: "networkidle" });
  await nav("Mint"); assert((await page.getByText("Mint free NFTs").count()) === 1, "mint gate");
  await nav("My NFTs"); assert((await page.getByText("Your NFTs live here").count()) === 1, "my nfts gate");
  await nav("My bids"); assert((await page.getByText("Your trades live here").count()) === 1, "my bids gate");
  await openCollection("Cars");
  assert((await page.getByText("Connect your wallet to place bids.").count()) === 1, "info banner");
  assert((await page.getByRole("button", { name: "Connect to bid" }).count()) >= 3, "cards show 'Connect to bid'");
  return "gates + 'Connect to bid' on every card";
});

let ME;
await scenario("U1 connect burner; the Faucet button leads to the testnet faucet", async () => {
  await page.locator("header").getByRole("button", { name: /^connect/i }).first().click();
  await page.getByRole("button", { name: "Unsafe Burner Wallet" }).click();
  await page.waitForTimeout(1200);
  ME = (await page.evaluate(() => localStorage.getItem("mysten-dapp-kit:selected-wallet-and-address")))?.match(/0x[0-9a-f]{64}/)?.[0];
  if (!ME) { console.log("ABORT: burner not connected"); process.exit(1); }
  const faucet = await page.getByRole("link", { name: /Faucet/ }).getAttribute("href");
  assert(faucet === `https://faucet.sui.io/?address=${ME}`, "the Faucet button opens the testnet faucet with this address: " + faucet);
  // The faucet page asks a person to press a button, so the script pays the wallet itself.
  await fund(ME, 1);
  await page.waitForFunction(() => /^1(\.0+)? SUI/.test(document.querySelector("[title^='Balance on']")?.textContent ?? ""), null, { timeout: 40000 });
  return "balance " + (await balanceText());
});

await scenario("U2 mint: single, ×3, and queue", async () => {
  await nav("Mint");
  await page.getByRole("button", { name: /^Mint/ }).nth(0).click();
  await page.getByRole("button", { name: /^Mint/ }).nth(1).click();
  assert((await page.getByRole("button", { name: /Queued/ }).count()) === 1, "one queued card");
  await page.getByText("Minted", { exact: true }).first().waitFor({ timeout: 60000 });
  await page.waitForFunction(() => !/Queued|Minting…/.test(document.body.innerText), null, { timeout: 90000 });
  await toastsGone();
  const inc = page.getByRole("button", { name: "Increase quantity" }).nth(5);
  await inc.click(); await inc.click();
  await page.getByRole("button", { name: "Mint ×3" }).click();
  await toastWait(/Minted ×3/);
  await toastsGone();
  const mine = await owned(ME);
  const names = mine.map((o) => o.name).sort().join(", ");
  assert(mine.length === 5, "5 NFTs owned: " + names);
  return names;
});
let my = Object.fromEntries((await owned(ME)).map((o) => [o.id, o.name]));
const idByName = (n) => Object.entries(my).find(([, v]) => v === n)?.[0];
const mansions = Object.entries(my).filter(([, v]) => v === "Rare Mansion").map(([k]) => k);

await scenario("U3 collection: own cards say 'You own this', others 'Place a bid'; the rarity filter narrows the list", async () => {
  await openCollection("Cars");
  assert((await page.getByText("You own this").count()) === 2, "2 owned cars");
  const biddable = await page.getByRole("button", { name: "Place a bid" }).count();
  assert(biddable >= 4, "at least 4 biddable");
  // Six cars are listed and one is rare: the filter keeps it alone and writes the choice to the URL.
  const filter = page.getByRole("group", { name: "Filter by rarity" });
  await filter.getByRole("button", { name: /^Rare, 1 / }).click();
  await page.waitForTimeout(300);
  assert(/rarity=rare/.test(page.url()), "the choice is in the URL: " + page.url());
  assert((await cardFor("Bob Supercar").count()) === 1 && (await page.getByText("Bob Sedan", { exact: true }).count()) === 0, "only the rare car is listed");
  await filter.getByRole("button", { name: "All" }).click();
  await page.waitForTimeout(300);
  assert((await page.getByText("Bob Sedan", { exact: true }).count()) === 1 && !/rarity=/.test(page.url()), "All restores the list");
  return `2 owned, ${biddable} biddable; Rare filter shows 1 of 6`;
});

await scenario("U4a mixed-collection bid, NFT-only via Skip (Rare Mansion + Common Sedan -> Bob Supercar)", async () => {
  await cardFor("Bob Supercar").getByRole("button", { name: "Place a bid" }).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("checkbox", { name: /Rare Mansion/ }).first().click();
  const sedan = page.getByRole("checkbox", { name: /Common Sedan/ });
  assert((await sedan.getAttribute("aria-disabled")) !== "true", "picking a house does not lock the cars");
  await sedan.click();
  assert((await sedan.getAttribute("aria-checked")) === "true", "a car joins the house in the same offer");
  await page.getByRole("button", { name: "Review trade" }).click();
  await page.getByRole("button", { name: "Place bid" }).click();
  await toastWait(/Bid placed/);
  await toastsGone();
  const left = (await owned(ME)).map((o) => o.name);
  assert(left.filter((n) => n === "Rare Mansion").length === 2 && !left.includes("Common Sedan"), "one mansion and the sedan escrowed");
  const [bidId] = await liveBidIdsOf(ME);
  const requestedType = await lib.bidType(bidId);
  const escrowTypes = [...new Set((await lib.escrowOf(bidId)).map((n) => n.type))].sort();
  assert(requestedType === lib.CAR && escrowTypes.join() === [lib.CAR, lib.HOUSE].sort().join(), `Bid<Car> escrowing a house and a car, got ${requestedType} / ${escrowTypes}`);
  return "a house and a car escrowed in one Bid<Car>";
});
await scenario("U4b bid SUI-only 0.5 (-> Bob Mansion)", async () => {
  await openCollection("Houses");
  const before = await balance(ME);
  await cardFor("Bob Mansion").getByRole("button", { name: "Place a bid" }).click();
  await page.getByRole("button", { name: "0.5 SUI" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  assert((await page.getByText("0.5 SUI", { exact: true }).count()) >= 1, "step 2 shows 0.5 SUI");
  const review = page.getByRole("button", { name: "Review trade" });
  assert(!(await review.isDisabled()), "Review enabled with SUI only");
  await review.click();
  await page.getByRole("button", { name: "Place bid" }).click();
  await toastWait(/Bid placed/); await toastsGone();
  const after = await balance(ME);
  assert(before - after >= 500_000_000n, "0.5 SUI left the wallet");
  return `balance -${(Number(before - after) / 1e9).toFixed(4)} SUI`;
});
await scenario("U4c bid NFT + SUI (Rare Mansion + 0.1 -> Bob Cottage)", async () => {
  await cardFor("Bob Cottage").getByRole("button", { name: "Place a bid" }).click();
  await page.getByLabel("SUI amount").fill("0.1");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("checkbox", { name: /Rare Mansion/ }).first().click();
  await page.getByRole("button", { name: "Review trade" }).click();
  await page.getByRole("button", { name: "Place bid" }).click();
  await toastWait(/Bid placed/); await toastsGone();
  const placed = await Promise.all((await liveBidIdsOf(ME)).map(async (id) => (await client.core.getObject({ objectId: id, include: { json: true } })).object.json));
  const onCottage = placed.find((bid) => bid.target_nft_id === b["Bob Cottage"]);
  assert(onCottage?.offered_count === "1" && onCottage.offered_sui === "100000000", "the bid on Bob Cottage escrows one NFT and 0.1 SUI");
  return "one NFT and 0.1 SUI escrowed in the bid on Bob Cottage";
});
await scenario("U4d validation: bad amount blocks Continue, Skip still works, close resets", async () => {
  await openCollection("Tickets");
  await cardFor("Bob Ticket").getByRole("button", { name: "Place a bid" }).click();
  await page.getByLabel("SUI amount").fill("abc");
  assert((await page.getByText("Enter a valid SUI amount").count()) === 1, "error shown");
  assert(await page.getByRole("button", { name: "Continue" }).isDisabled(), "Continue disabled");
  await page.getByLabel("SUI amount").fill("0");
  assert(await page.getByRole("button", { name: "Continue" }).isDisabled(), "Continue disabled for 0");
  await page.getByRole("button", { name: "Skip" }).click();
  assert((await page.getByText("Review trade").count()) === 1, "on step 2");
  assert(await page.getByRole("button", { name: "Review trade" }).isDisabled(), "Review disabled with nothing offered");
  await page.getByRole("button", { name: "Close" }).first().click();
  await page.waitForTimeout(400);
  await cardFor("Bob Ticket").getByRole("button", { name: "Place a bid" }).click();
  assert((await page.getByText("Add SUI to your offer").count()) === 1, "reopened at step 1");
  await page.getByRole("button", { name: "Close" }).first().click();
  return "ok";
});

await scenario("U5 My bids > Placed lists 3, expand shows give/get, cancel SUI-only bid refunds", async () => {
  await nav("My bids");
  await page.getByRole("tab", { name: /Placed/ }).click();
  await settleQueries();
  const rows = page.locator("[role=button][aria-expanded]");
  assert((await rows.count()) === 3, "3 placed rows, got " + (await rows.count()));
  const card = await expandCard("Bid on Bob Mansion");
  assert((await card.getByText("You give").count()) === 1 && (await card.getByText("You get").count()) === 1, "panels");
  const before = await balance(ME);
  await card.getByRole("button", { name: "Cancel bid" }).click();
  await toastWait(/Bid cancelled/); await toastsGone();
  await settleQueries();
  assert((await rows.count()) === 2, "2 rows after cancel");
  assert((await balance(ME)) - before >= 490_000_000n, "0.5 SUI refunded");
  return "refund ok";
});

await scenario("U6 My NFTs: 3 locked, dialog, link to My bids", async () => {
  await nav("My NFTs"); await settleQueries();
  assert((await page.getByText("In a bid").count()) === 3, "3 locked badges");
  assert(/2 in your wallet, 3 locked/.test(await page.getByText(/in your wallet/).textContent()), "meta");
  await page.getByText("In a bid").first().locator("xpath=ancestor::*[@role='button']").click();
  await page.getByRole("heading", { name: "Locked in your bid" }).waitFor();
  await page.getByRole("link", { name: "View in My bids" }).click();
  await page.waitForURL(/my-bids/);
  return "ok";
});

my = Object.fromEntries((await owned(ME)).map((o) => [o.id, o.name]));
const X = idByName("Uncommon Coupe"); const Y = mansions.find((id) => my[id]);
// Bob's two bids escrow two collections each, so accepting and rejecting from the UI release mixed escrows.
const bidBobX = await sdkBid(bob, [b["Bob Mansion"], b["Bob Sedan"]], 0n, X);
const bidCarolX = await sdkBid(carol, [c["Carol Sedan"]], 250_000_000n, X);
const bidBobY = await sdkBid(bob, [b["Bob Coupe"], b["Bob Ticket"]], 0n, Y);
await scenario("U7a Received tab shows 3 incoming; My NFTs badges 2 + 1", async () => {
  await nav("Mint"); await nav("My NFTs"); await settleQueries();
  assert((await page.getByText("2 bids", { exact: true }).count()) === 1, "coupe shows 2 bids");
  assert((await page.getByText("1 bid", { exact: true }).count()) === 1, "mansion shows 1 bid");
  await nav("My bids"); await settleQueries();
  assert(/3/.test(await page.getByRole("tab", { name: /Received/ }).textContent()), "received count 3");
  return "ok";
});
await scenario("U7b accept Bob's mixed bid on Coupe from My NFTs; Carol's conflicting bid leaves my list but stays on chain", async () => {
  await nav("My NFTs"); await settleQueries();
  await page.getByText("2 bids", { exact: true }).locator("xpath=ancestor::*[@role='button']").click();
  await page.getByRole("heading", { name: "Incoming bids" }).waitFor();
  const bobRow = page.locator("div.rounded-\\[14px\\]", { hasText: B.slice(0, 6) }).first();
  await bobRow.getByRole("button", { name: "Accept trade" }).click();
  await toastWait(/Trade complete/); await toastsGone(); await settleQueries();
  assert((await ownerOf(X)) === B, "coupe went to bob");
  assert((await ownerOf(b["Bob Mansion"])) === ME && (await ownerOf(b["Bob Sedan"])) === ME, "bob's house and car arrived for my car");
  assert(await bidExists(bidCarolX), "carol's bid still on chain");
  await nav("My bids"); await settleQueries();
  assert(/1/.test(await page.getByRole("tab", { name: /Received/ }).textContent()), "received now 1");
  return "conflicting bid follows the NFT";
});
await scenario("U7c reject Bob's mixed bid on Mansion from My bids > Received", async () => {
  await page.getByRole("tab", { name: /Received/ }).click();
  const card = await expandCard("targeting Rare Mansion");
  await card.getByRole("button", { name: "Reject", exact: true }).click();
  await toastWait(/Bid rejected/); await toastsGone(); await settleQueries();
  assert((await ownerOf(Y)) === ME, "mansion still mine");
  assert((await ownerOf(b["Bob Coupe"])) === B && (await ownerOf(b["Bob Ticket"])) === B, "bob's coupe and ticket back to bob");
  assert(!(await bidExists(bidBobY)), "bid gone");
  assert((await page.getByText("No bids received yet").count()) === 1, "empty state");
  return "ok";
});

const placed = await liveBidIdsOf(ME);
await scenario("U8a Bob accepts my NFT-only bid: My bids updates, Supercar arrives, Mansion gone", async () => {
  const withTargets = await Promise.all(placed.map(async (id) => ({ id, json: (await client.core.getObject({ objectId: id, include: { json: true } })).object.json })));
  const supercarBid = withTargets.find((x) => x.json.target_nft_id === b["Bob Supercar"]).id;
  await exec(bob, acceptTx(supercarBid, b["Bob Supercar"]));
  await nav("My NFTs"); await settleQueries();
  assert((await page.getByText("Bob Supercar").count()) === 1, "supercar shown");
  assert((await page.getByText("In a bid").count()) === 1, "only mansion still locked");
  await nav("My bids"); await page.getByRole("tab", { name: /Placed/ }).click(); await settleQueries();
  assert((await page.locator("[role=button][aria-expanded]").count()) === 1, "1 placed left");
  return "ok";
});
await scenario("U8b Bob rejects my NFT+SUI bid: Mansion and 0.1 SUI come back", async () => {
  const [cottageBid] = await liveBidIdsOf(ME);
  const before = await balance(ME);
  await exec(bob, rejectTx(cottageBid, b["Bob Cottage"]));
  await nav("My NFTs"); await settleQueries();
  assert((await page.getByText("In a bid").count()) === 0, "nothing locked");
  assert((await balance(ME)) - before === 100_000_000n, "0.1 SUI refunded exactly");
  await nav("My bids"); await page.getByRole("tab", { name: /Placed/ }).click(); await settleQueries();
  assert((await page.getByText("You haven't placed any bids yet").count()) === 1, "placed empty");
  return "ok";
});

await scenario("U9 stale incoming bid (cancelled by bidder while on screen): Accept shows a failure toast", async () => {
  const stale = await sdkBid(carol, [c["Carol Pass"]], 0n, Y);
  findings.push("Lists do not poll: a bid placed while you sit on My bids only appears after navigating away and back.");
  await nav("My NFTs"); await nav("My bids"); await page.getByRole("tab", { name: /Received/ }).click();
  await bidCard("targeting Rare Mansion").waitFor({ timeout: 30000 });
  await exec(carol, cancelTx(stale));
  const card = await expandCard("targeting Rare Mansion");
  await card.getByRole("button", { name: "Accept trade" }).click();
  await toastWait(/Accept failed/, 30000);
  const desc = await page.locator("[data-sonner-toast]").first().textContent();
  findings.push("Stale-bid toast text: " + desc);
  await toastsGone();
  return desc.slice(0, 120);
});

await scenario("U9b types outside the catalog: a bid on my Mansion that escrows a Coin<SUI> is listed and rejectable; a bid asking for another type than its target's is hidden", async () => {
  const tx = new Transaction();
  const [offeredCoin, noSui] = tx.splitCoins(tx.gas, [300_000_000n, 0n]);
  const draft = tx.moveCall({ target: `${lib.PACKAGE_ID}::barter::new`, typeArguments: [lib.HOUSE], arguments: [noSui, tx.pure.option("id", Y)] });
  tx.moveCall({ target: `${lib.PACKAGE_ID}::barter::escrow`, typeArguments: [lib.COIN, lib.HOUSE], arguments: [draft, tx.makeMoveVec({ type: lib.COIN, elements: [offeredCoin] })] });
  tx.moveCall({ target: `${lib.PACKAGE_ID}::barter::place`, typeArguments: [lib.HOUSE], arguments: [draft] });
  const foreign = bidIdOf(await exec(carol, tx));
  const unacceptable = await bidIdOf(await exec(carol, placeTx([c["Carol Pass"]], 0n, Y, { requestedType: lib.CAR })));
  await nav("My NFTs"); await nav("My bids"); await page.getByRole("tab", { name: /Received/ }).click(); await settleQueries();
  assert(/1/.test(await page.getByRole("tab", { name: /Received/ }).textContent()), "only the acceptable bid is listed: " + (await page.getByRole("tab", { name: /Received/ }).textContent()));
  const card = await expandCard("targeting Rare Mansion");
  const before = await balance(C);
  await card.getByRole("button", { name: "Reject", exact: true }).click();
  await toastWait(/Bid rejected/); await toastsGone(); await settleQueries();
  assert(!(await bidExists(foreign)), "foreign-type bid rejected from the UI");
  assert((await balance(C)) - before === 300_000_000n, "the offered coin went back to carol");
  assert(await bidExists(unacceptable), "the unacceptable bid is still on chain, just not listed");
  await exec(carol, cancelTx(unacceptable));
  return "listed, rejected through the UI with the bid's own types; malformed bid hidden";
});

await scenario("U9c place and cancel a mixed bid from the UI (Bob Sedan + Bob Mansion -> Bob Ticket)", async () => {
  await openCollection("Tickets");
  await cardFor("Bob Ticket").getByRole("button", { name: "Place a bid" }).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("checkbox", { name: /Bob Sedan/ }).click();
  await page.getByRole("checkbox", { name: /Bob Mansion/ }).click();
  await page.getByRole("button", { name: "Review trade" }).click();
  await page.getByRole("button", { name: "Place bid" }).click();
  await toastWait(/Bid placed/); await toastsGone();
  const [bidId] = await liveBidIdsOf(ME);
  assert((await lib.escrowOf(bidId)).length === 2 && (await ownerOf(b["Bob Sedan"])) !== ME, "the car and the house are escrowed");
  await nav("My bids"); await page.getByRole("tab", { name: /Placed/ }).click(); await settleQueries();
  const card = await expandCard("Bid on Bob Ticket");
  await card.getByRole("button", { name: "Cancel bid" }).click();
  await toastWait(/Bid cancelled/); await toastsGone(); await settleQueries();
  assert(!(await bidExists(bidId)), "bid gone");
  assert((await ownerOf(b["Bob Sedan"])) === ME && (await ownerOf(b["Bob Mansion"])) === ME, "both collections came back");
  assert(!(await lib.receiptsOf(ME)).some((r) => r.bidId === bidId), "the cancelled bid's receipt went with it");
  assert((await liveBidIdsOf(ME)).length === 0, "the receipts of the bids Bob closed remain, and none points to a live bid");
  return "two collections escrowed and returned through the UI; its receipt deleted with it";
});

await scenario("U10 mobile 390px: nav, mint chips, My NFTs sheet, bid flow steps, no horizontal scroll on any of them", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = async (screen) => assert(!(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), "horizontal overflow on " + screen);
  await nav("Mint"); await page.waitForTimeout(400);
  assert((await page.getByRole("button", { name: "Houses" }).count()) === 1, "collection chips");
  await fits("Mint");
  await nav("My NFTs"); await settleQueries();
  await fits("My NFTs");
  await page.locator("[role=button]").filter({ hasText: "Rare Mansion" }).first().click();
  await page.getByRole("heading", { name: "Incoming bids" }).waitFor();
  await fits("the incoming bids sheet");
  await page.keyboard.press("Escape");
  await openCollection("Houses");
  await fits("a collection page");
  await cardFor("Carol Townhouse").getByRole("button", { name: "Place a bid" }).click();
  assert((await page.getByLabel(/Step 1 of 3/).count()) === 1, "step dots");
  await fits("the bid dialog, step 1");
  await page.getByRole("button", { name: "Skip" }).click();
  assert((await page.getByLabel(/Step 2 of 3/).count()) === 1, "step 2 dots");
  await fits("the bid dialog, step 2");
  await page.getByRole("button", { name: "Back" }).click();
  assert((await page.getByLabel(/Step 1 of 3/).count()) === 1, "back works");
  await page.getByRole("button", { name: "Close" }).first().click();
  return "five screens fit in 390 px";
});

console.log("\n==== SUMMARY ====");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}`);
const passed = results.filter((r) => r.ok).length;
console.log(`${passed}/${results.length} passed`);
console.log("FINDINGS:\n" + (findings.join("\n") || "none"));
console.log("BROWSER ERRORS:\n" + (errors.join("\n") || "none"));
await browser.close();
server?.kill();
await refund();
process.exit(passed === results.length ? 0 : 1);
