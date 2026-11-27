// Reads mainnet's gas parameters for the cost projection in the thesis. Read-only: nothing is sent there.
import { SuiGrpcClient } from "@mysten/sui/grpc";

const client = new SuiGrpcClient({ network: "mainnet", baseUrl: "https://fullnode.mainnet.sui.io:443" });
const call = await client.ledgerService.getEpoch({ readMask: { paths: ["epoch", "reference_gas_price", "protocol_config"] } });
const epoch = call.response.epoch;
const attributes = epoch.protocolConfig?.attributes ?? {};
const pick = (key) => attributes[key];
console.log("mainnet", JSON.stringify({ epoch: String(epoch.epoch), rgp: String(epoch.referenceGasPrice), protocolVersion: String(epoch.protocolConfig?.protocolVersion), storage_gas_price: pick("storage_gas_price"), storage_rebate_rate: pick("storage_rebate_rate"), max_arguments: pick("max_arguments"), max_programmable_tx_commands: pick("max_programmable_tx_commands"), max_input_objects: pick("max_input_objects"), max_gas_budget: pick("max_gas_budget") }));
