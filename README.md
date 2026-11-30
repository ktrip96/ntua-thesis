# NFT Barter Marketplace on Sui

Diploma thesis, School of Electrical and Computer Engineering, National Technical University of Athens.

## Deployed on Sui testnet

Both Move packages are published on testnet and immutable. The app in this repository talks to them out of the box.

| Package | ID |
| --- | --- |
| Barter protocol (`sources/barter.move`) | [`0xfaf2c8d4d29ec64be2797874b9cef92ce3f688f6a652933248607461fb4f1979`](https://suiscan.xyz/testnet/object/0xfaf2c8d4d29ec64be2797874b9cef92ce3f688f6a652933248607461fb4f1979) |
| Demo collections (`collections/`) | [`0x32a120c4952f45988d08bd006032e51c2c85b2f484d6ca572f7ffec40833a3d2`](https://suiscan.xyz/testnet/object/0x32a120c4952f45988d08bd006032e51c2c85b2f484d6ca572f7ffec40833a3d2) |

The IDs are recorded in `Published.toml` and `collections/Published.toml`, which is where the app and the scripts read them from.

## Running the app

### 1. Prerequisites

- Git
- Node.js 22 or newer, from [nodejs.org](https://nodejs.org) or a package manager (`brew install node`, `winget install OpenJS.NodeJS.LTS`)

The Sui CLI is not needed to run the app, only to deploy your own copy or to run the checks.

**Windows note.** The helper scripts in `scripts/` are bash. Run the commands below from **Git Bash** (installed with Git for Windows), not PowerShell, so that the npm `predev` hook works. WSL is not required.

### 2. Clone

```bash
git clone https://github.com/ktrip96/ntua-thesis.git
cd ntua-thesis
```

### 3. Start the frontend

```bash
cd app
npm ci
npm run dev
```

Open http://localhost:5173. The frontend reads and writes testnet through the gRPC API of the public full node, at `https://fullnode.testnet.sui.io`.

### 4. Connect a wallet and get test SUI

Any Sui wallet set to **Testnet** works, for example the [Slush](https://slush.app) browser extension. Without a wallet installed, the connect dialog still offers Slush's web wallet and, in development mode, a **Burner Wallet**: a throwaway key kept in the page, replaced by a new one on every reload.

Press **Faucet** in the header to open the testnet faucet with your address filled in. A few tenths of a SUI cover dozens of transactions.

### 5. Use the app

Mint NFTs on the **Mint** page, then place bids from the **Marketplace**. A bid targets one NFT and can offer SUI together with NFTs from any of your collections, mixed in the same bid. Placing a bid leaves a receipt in your wallet and a notice at the address of the NFT you bid on. **My bids** finds your bids from the receipts and the bids on your NFTs from the notices, so neither list depends on how much history a node keeps.

The marketplace already holds a few demo NFTs. Their owners are throwaway accounts, so bids on them can be placed and cancelled but nobody will accept them. To see a trade complete, use two accounts: mint with one, bid with the other, then switch back and accept.

The marketplace pages list every NFT of the three collections. The full node's gRPC API lists objects by owner only, so this one list comes from Sui's public GraphQL service, which indexes the live objects by type. A public node keeps about two weeks of events; a list built from mint events would lose older NFTs.

The "View on Suiscan" links open the transaction, object or address on [Suiscan](https://suiscan.xyz/testnet).

## Deploying your own copy

This needs the Sui CLI, 1.85 or newer: the collections create their `Display` objects through the framework's display registry, which older versions do not have. It is installed with [suiup](https://github.com/MystenLabs/suiup), the installer recommended by the [Sui documentation](https://docs.sui.io/getting-started/onboarding/sui-install):

```bash
curl -sSfL https://raw.githubusercontent.com/MystenLabs/suiup/main/install.sh | sh
suiup install sui
sui --version
```

On Windows, download the latest `suiup` zip from its [releases page](https://github.com/MystenLabs/suiup/releases), extract it into a folder on your `PATH`, then run the same `suiup install sui`. Alternatives: `brew install sui` on macOS/Linux, `choco install sui` on Windows.

The scripts use the CLI environment named `testnet` and the CLI's active address, which pays the gas. A new CLI config already has that environment. Publishing the two packages costs about 2.2 SUI.

```bash
sui client -y envs                 # creates the CLI config without prompts, if there is none
sui client active-address          # fund this address at https://faucet.sui.io
bash scripts/deploy.sh             # publishes both packages, creates the Display objects, makes them immutable, writes the package IDs to app/.env
(cd app && npm run seed)           # optional: two demo accounts with six NFTs each
```

The repository holds two Move packages, published separately: the barter protocol at the root (`sources/barter.move`) and the three demo collections in `collections/`. Neither depends on the other, so the protocol trades the collections' NFTs exactly as it would those of anyone else's package.

`scripts/deploy.sh` makes a new deployment on every run and records it in the two `Published.toml` files, replacing the IDs above. It publishes the protocol, then the collections, and creates the `Display` of each collection: a `Display` lives in the shared registry at `0xd`, which a module initializer cannot receive, so the script calls `car::new_display`, `house::new_display` and `ticket::new_display` with the package `Publisher` and shares the results. It destroys the `UpgradeCap` of both packages (`package::make_immutable`): the protocol promises that nobody holds a privileged key, and whoever kept that capability could publish a new version of the code.

## Checks

```bash
sui move test --build-env testnet                       # Move unit tests of the protocol
(cd collections && sui move test --build-env testnet)   # Move unit tests of the collections
cd app && npm run verify:contract   # end-to-end scenarios against the deployed protocol
cd app && npm run verify:ui         # browser flows through the real frontend
cd app && npm run gas               # gas per operation, and the same swap as two Kiosk sales
cd app && npm run bench             # stress tests
```

The Move unit tests run locally. The other four send real transactions on testnet and need the Sui CLI, as above. Testnet has no faucet that a script can call, so the CLI's active address pays: each script moves SUI to a throwaway account, funds its test accounts from it and sends back what is left when it ends. The scenarios, for example, borrow 40 SUI and return about 38.6. The keys of those throwaway accounts are kept in `app/.run-accounts/` until the SUI is back, so a run that is cut short loses nothing: `npm run refund` returns what it left behind.

Minting is open and the app lists every NFT of its collections, so a check that minted into the deployed collections would fill the marketplace with test NFTs for good. The checks therefore mint into their own publication of the same collections source, which `scripts/test-collections.sh` publishes on first use (about 1.1 SUI) and remembers in `.test-collections`. The protocol under test is always the deployed one. `npm run verify:ui` publishes a fresh copy on every run and starts its own dev server on port 5199 to show it, because the flows count the cards on screen.

`npm run gas` also measures a baseline: the same car-for-house exchange done as two sales through Sui's Kiosk. A Kiosk purchase needs a transfer policy that only the package publisher can create, so the script calls the `sui` CLI once with the account that published the checks' copy of the collections. A single stress test can be run by name, for example `npm run bench -- contention`.
