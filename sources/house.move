/// The Houses demo collection: freely mintable collectibles with wallet `Display`.
/// Metadata is caller supplied and deliberately unvalidated.
module nft_barter::house;

use std::string::String;
use sui::{display, event, package};

// === Public Structs ===

/// One-time witness; claims the `Publisher` that owns the `Display`.
public struct HOUSE has drop {}

/// A house collectible. `barter` never names this type: it trades any
/// `key + store` object.
public struct House has key, store {
    id: UID,
    name: String,
    description: String,
    image_url: String,
    rarity: String,
}

/// A new house exists. Lets clients discover the collection without an indexer.
public struct NftMinted has copy, drop {
    nft_id: ID,
}

// === Private Initialization ===

fun init(otw: HOUSE, ctx: &mut TxContext) {
    let publisher = package::claim(otw, ctx);

    let mut house_display = display::new_with_fields<House>(
        &publisher,
        vector[b"name", b"description", b"image_url", b"rarity"].map!(|key| key.to_string()),
        vector[b"{name}", b"{description}", b"{image_url}", b"{rarity}"].map!(
            |template| template.to_string(),
        ),
        ctx,
    );
    house_display.update_version();

    transfer::public_transfer(publisher, ctx.sender());
    transfer::public_transfer(house_display, ctx.sender());
}

// === Public Functions ===

/// Mints a house and returns it; the transaction decides where it goes, so a
/// PTB can mint and bid in one go.
public fun mint(
    name: String,
    description: String,
    image_url: String,
    rarity: String,
    ctx: &mut TxContext,
): House {
    let house = House {
        id: object::new(ctx),
        name,
        description,
        image_url,
        rarity,
    };

    event::emit(NftMinted { nft_id: house.id.to_inner() });

    house
}

// === Test-Only Functions ===

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(HOUSE {}, ctx);
}

#[test_only]
/// Field snapshot in declaration order, for asserting minted metadata.
public fun metadata(self: &House): (String, String, String, String) {
    (self.name, self.description, self.image_url, self.rarity)
}
