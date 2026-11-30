import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";

// The figures show a marketplace that holds only their own NFTs: a fresh copy of the collections
// (lib.mjs publishes it on load) and a dev server that shows that copy.
process.env.COLLECTIONS = "fresh";
const { CATALOG: CAT, COLLECTIONS_ID, PACKAGE_ID, TYPES, client, exec, fund, refund, sleep } = await import("./lib.mjs");

let server;
async function startApp(port = 5199) {
  const url = `http://localhost:${port}`;
  server = spawn("npx", ["vite", "--port", String(port), "--strictPort"], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, VITE_COLLECTIONS_PACKAGE_ID: COLLECTIONS_ID }, stdio: "ignore" });
  for (let tries = 0; tries < 60; tries++) { if (await fetch(url).then((r) => r.ok, () => false)) return url; await sleep(500); }
  throw new Error("the dev server did not start on " + url);
}
// APP_URL names an app that is already running and already shows this run's collections.
const APP = process.env.APP_URL ?? (await startApp());
const OUT = new URL("../../Thesis/latex/figures/shots", import.meta.url).pathname;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function owned(a) { const out = []; for (const type of Object.values(TYPES)) { const { objects } = await client.core.listOwnedObjects({ owner: a, type, include: { json: true } }); out.push(...objects.map(o => ({ id: o.objectId, name: o.json?.name, type }))); } return out; }
function mintTx(names, to) { const tx = new Transaction(); const m = names.map(n => { const [d, img, c, r] = CAT[n]; return tx.moveCall({ target: `${TYPES[c].split("::").slice(0, 2).join("::")}::mint`, arguments: [n, d, img, r].map(s => tx.pure.string(s)) }); }); tx.transferObjects(m, to); return tx; }
// `offered` and `target` are entries of owned(): one `escrow` per offered collection, typed by the target's.
function bidTx(offered, mist, target) {
  const tx = new Transaction();
  const [c] = tx.splitCoins(tx.gas, [mist]);
  const draft = tx.moveCall({ target: `${PACKAGE_ID}::barter::new`, typeArguments: [target.type], arguments: [c, tx.pure.option("id", target.id)] });
  for (const type of new Set(offered.map(n => n.type))) tx.moveCall({ target: `${PACKAGE_ID}::barter::escrow`, typeArguments: [type, target.type], arguments: [draft, tx.makeMoveVec({ type, elements: offered.filter(n => n.type === type).map(n => tx.object(n.id)) })] });
  tx.moveCall({ target: `${PACKAGE_ID}::barter::place`, typeArguments: [target.type], arguments: [draft] });
  return tx;
}
const pick = (list, name) => list.find(n => n.name === name);

const bob = new Ed25519Keypair(), carol = new Ed25519Keypair();
const B = bob.toSuiAddress(), C = carol.toSuiAddress();
await fund([bob, carol], 2);
await exec(bob, mintTx(["Rare Supercar", "Uncommon Coupe", "Common Sedan", "Rare VIP Festival Pass", "Uncommon Concert Ticket"], B));
await exec(carol, mintTx(["Common Cottage", "Uncommon Concert Ticket", "Rare Supercar", "Uncommon Coupe"], C));
log("counterparties ready");

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1.5 });
// Lets a screenshot wait until the page's requests have gone quiet, so that it shows the lists
// as they are after a transaction and not as they were before it.
await ctx.addInitScript(() => {
  let pending = 0, quietSince = Date.now();
  const nativeFetch = window.fetch;
  window.fetch = (...args) => { pending++; return nativeFetch(...args).finally(() => { pending--; quietSince = Date.now(); }); };
  window.__quietFor = () => (pending > 0 ? 0 : Date.now() - quietSince);
});
const page = await ctx.newPage();
const errors = []; page.on("pageerror", e => errors.push(e.message));
const imagesLoaded = () => page.waitForFunction(() => Array.from(document.images).every(i => i.complete), null, { timeout: 30000 }).catch(() => log("images pending"));
const settle = async (ms = 600) => { await imagesLoaded(); await page.waitForTimeout(ms); };
// A toast stays for about four seconds, so the wait for a refreshed list is capped below that.
const refreshed = async () => { await page.waitForTimeout(300); await page.waitForFunction(() => window.__quietFor() > 500, null, { timeout: 2600, polling: 100 }).catch(() => log("list still loading")); };
const shot = async (name, full = false) => { if (!KEEP_TOAST.has(name)) await page.locator("[data-sonner-toast]").first().waitFor({ state: "detached", timeout: 15000 }).catch(() => {}); await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 90, fullPage: full }); log("shot", name); };
const nav = async (name) => { await page.locator("header nav:visible").getByRole("link", { name, exact: true }).click(); await page.waitForTimeout(400); };
const toast = async (re) => { await page.getByText(re).first().waitFor({ timeout: 60000 }); };
const toastsGone = async () => { await page.waitForTimeout(3800); await page.locator("[data-sonner-toast]").first().waitFor({ state: "detached", timeout: 15000 }).catch(() => {}); await page.waitForTimeout(300); };
const KEEP_TOAST = new Set(["05-mint-toast", "13-bid-placed-toast", "17-accepting", "18-trade-complete", "19-bid-rejected", "20-bid-cancelled"]);
const card = (name) => page.locator("div.surface", { has: page.getByText(name, { exact: true }) }).first();
const bidCard = (text) => page.locator("div.surface", { has: page.getByText(text) }).first();

await page.goto(APP + "/", { waitUntil: "networkidle" }); await page.getByText(/^\d+ minted$/).nth(2).waitFor({ timeout: 30000 }); await settle(1200);
await shot("01-home-disconnected");
await page.locator("header").getByRole("button", { name: /^connect/i }).click();
await page.getByRole("button", { name: "Unsafe Burner Wallet" }).waitFor(); await page.waitForTimeout(600);
await shot("02-connect-modal");
await page.getByRole("button", { name: "Unsafe Burner Wallet" }).click(); await page.waitForTimeout(1200);
const ME = (await page.evaluate(() => localStorage.getItem("mysten-dapp-kit:selected-wallet-and-address")))?.match(/0x[0-9a-f]{64}/)?.[0];
// The faucet page asks a person to press a button, so the script pays the wallet itself.
await fund(ME, 5);
await page.waitForFunction(() => /^5(\.0+)? SUI/.test(document.querySelector("[title^='Balance on']")?.textContent ?? ""), null, { timeout: 40000 }); await settle(400);
await shot("08-home-connected");

await nav("Mint"); await settle(800);
await shot("03-mint");
const mintBtn = (name) => card(name).getByRole("button", { name: /^Mint/ });
await mintBtn("Common Sedan").click(); await page.waitForTimeout(150);
await shot("04-mint-pending");
await toast(/^Minted$/); await page.waitForTimeout(400);
await shot("05-mint-toast");
await toastsGone();
for (const n of ["Uncommon Townhouse", "Common Cottage", "Rare Mansion", "Common Movie Ticket"]) { await mintBtn(n).click(); await toast(/^Minted$/); await toastsGone(); }
const mine = await owned(ME);
log("mine:", mine.map(n => n.name).join(", "));

await nav("Marketplace"); await page.getByRole("link", { name: /Cars/i }).first().click(); await settle(1000);
// The whole page, so that the visitor's own card in the second row is in the picture.
await shot("09-collection", true);

const bobs = await owned(B);
await card("Rare Supercar").getByRole("button", { name: "Place a bid" }).first().click(); await page.waitForTimeout(500);
await page.getByLabel("SUI amount").fill("1.5"); await page.waitForTimeout(300);
await shot("10-bid-step1");
await page.getByRole("button", { name: "Continue" }).click(); await page.waitForTimeout(500);
// The offer mixes collections: a house, a ticket and SUI for a car.
await page.getByRole("checkbox", { name: /Uncommon Townhouse/ }).click();
await page.getByRole("checkbox", { name: /Common Movie Ticket/ }).click(); await settle(400);
await shot("11-bid-step2");
await page.getByRole("button", { name: "Review trade" }).click(); await settle(500);
await shot("12-bid-step3");
await page.getByRole("button", { name: "Place bid" }).click(); await toast(/Bid placed/); await page.waitForTimeout(500);
await shot("13-bid-placed-toast");
await toastsGone();
await nav("My bids"); await page.getByRole("tab", { name: /Placed/ }).click(); await bidCard("Bid on Rare Supercar").waitFor({ timeout: 30000 }); await settle(500);
await shot("14-my-bids-placed");

// The bids below target the two houses that the bid above left in the wallet.
const mansion = pick(mine, "Rare Mansion"), cottage = (await owned(ME)).find(n => n.name === "Common Cottage");
await exec(bob, bidTx([pick(bobs, "Uncommon Coupe")], 500_000_000n, mansion));
const carols = await owned(C);
await exec(carol, bidTx([pick(carols, "Rare Supercar")], 0n, mansion));
await exec(bob, bidTx([pick(bobs, "Rare VIP Festival Pass")], 0n, cottage));
await nav("My NFTs"); await page.getByText("2 bids", { exact: true }).waitFor({ timeout: 30000 }); await settle(600);
await shot("06-my-nfts");
await page.getByText("2 bids", { exact: true }).locator("xpath=ancestor::*[@role='button']").click();
await page.getByRole("heading", { name: "Incoming bids" }).waitFor(); await settle(600);
await shot("07-incoming-bids");
await page.keyboard.press("Escape"); await page.waitForTimeout(400);

await nav("My bids"); await page.getByRole("tab", { name: /Received/ }).click();
const mansionRow = bidCard("targeting Rare Mansion"); await mansionRow.waitFor({ timeout: 30000 });
const bobRow = page.locator("div.surface", { has: page.getByText(/0\.5 SUI/) }).first();
await bobRow.locator("[role=button][aria-expanded]").click(); await settle(500);
await shot("16-my-bids-received-expanded");
await bobRow.getByRole("button", { name: "Accept trade" }).click(); await page.waitForTimeout(120);
await shot("17-accepting");
await toast(/Trade complete/); await refreshed();
await shot("18-trade-complete");
await toastsGone();

const cottageRow = bidCard("targeting Common Cottage"); await cottageRow.waitFor({ timeout: 30000 });
await cottageRow.locator("[role=button][aria-expanded]").click(); await page.waitForTimeout(300);
await cottageRow.getByRole("button", { name: "Reject", exact: true }).click(); await toast(/Bid rejected/); await page.mouse.move(640, 700); await refreshed();
await shot("19-bid-rejected");
await toastsGone();

await page.getByRole("tab", { name: /Placed/ }).click();
const myBid = bidCard("Bid on Rare Supercar"); await myBid.waitFor({ timeout: 30000 });
await myBid.locator("[role=button][aria-expanded]").click(); await page.waitForTimeout(300);
await myBid.getByRole("button", { name: "Cancel bid" }).click(); await toast(/Bid cancelled/); await page.mouse.move(640, 700); await refreshed();
await shot("20-bid-cancelled");
await toastsGone();

const carols2 = await owned(C);
await exec(carol, bidTx([pick(carols2, "Uncommon Coupe")], 250_000_000n, cottage));
await page.setViewportSize({ width: 390, height: 844 });
await nav("Marketplace"); await settle(900); await shot("m1-home");
await page.getByRole("link", { name: /Cars/i }).first().click(); await settle(900); await shot("m2-collection");
await card("Rare Supercar").getByRole("button", { name: "Place a bid" }).first().click(); await page.waitForTimeout(500);
await page.getByRole("button", { name: "Skip" }).click(); await page.waitForTimeout(400);
await page.getByRole("checkbox", { name: /Uncommon Townhouse/ }).click();
await page.getByRole("button", { name: "Review trade" }).click(); await settle(500); await shot("m5-bid-review");
await page.getByRole("button", { name: "Back" }).click(); await page.waitForTimeout(200);
await page.getByRole("button", { name: "Back" }).click(); await page.waitForTimeout(200);
await page.getByRole("button", { name: "Close" }).first().click(); await page.waitForTimeout(400);
await nav("Mint"); await settle(900); await shot("m6-mint");
await nav("My NFTs"); await page.getByText("1 bid", { exact: true }).waitFor({ timeout: 30000 }); await settle(500);
await page.getByText("1 bid", { exact: true }).locator("xpath=ancestor::*[@role='button']").click();
await page.getByRole("heading", { name: "Incoming bids" }).waitFor(); await settle(600); await shot("m8-incoming-bids");
await page.keyboard.press("Escape"); await page.waitForTimeout(300);
await nav("My bids"); await page.getByRole("tab", { name: /Received/ }).click(); await bidCard("targeting Common Cottage").waitFor({ timeout: 30000 }); await settle(500); await shot("m9-my-bids");

log("errors:", errors.join(" | ") || "none");
await browser.close();
server?.kill();
await refund();
process.exit(0);
