// Returns the SUI of check runs that were cut short before their own refund.
// lib.mjs publishes the checks' copy of the collections on load if there is none; this script
// needs no collections, so it names the deployed ones.
process.env.COLLECTIONS = "app";
const { refundLeftovers } = await import("./lib.mjs");
await refundLeftovers();
