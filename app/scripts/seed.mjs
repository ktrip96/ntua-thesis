import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";

// The seed fills the marketplace the app shows, so it mints into the deployed collections,
// not into the copy the checks use. lib.mjs reads the choice when it loads.
process.env.COLLECTIONS = "app";
const { exec, fund, log, mintTx, refund } = await import("./lib.mjs");

const PICKS = [
  ["Common Sedan", "Uncommon Coupe", "Rare Supercar", "Common Cottage", "Rare Mansion", "Rare VIP Festival Pass"],
  ["Common Sedan", "Common Cottage", "Uncommon Townhouse", "Common Movie Ticket", "Uncommon Concert Ticket", "Rare VIP Festival Pass"],
];

for (const names of PICKS) {
  const kp = new Ed25519Keypair();
  await fund(kp, 0.2);
  await exec(kp, mintTx(names, kp.toSuiAddress()));
  log("seeded", kp.toSuiAddress().slice(0, 10), names.length, "NFTs");
}
await refund();
