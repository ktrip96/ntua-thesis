/// The Cars demo collection: freely mintable collectibles with wallet `Display`.
/// Metadata is caller supplied and deliberately unvalidated.
module demo_collections::car;

use std::string::String;
use sui::{
    display_registry::{Self, Display, DisplayCap, DisplayRegistry},
    event,
    package::{Self, Publisher},
};

// === Public Structs ===

/// One-time witness; claims the `Publisher` that authorizes `new_display`.
public struct CAR has drop {}

/// A car collectible. The barter package never names this type, or this
/// package: it trades any `key + store` object.
public struct Car has key, store {
    id: UID,
    name: String,
    description: String,
    image_url: String,
    rarity: String,
}

/// A new car exists. Lets clients discover the collection without an indexer.
public struct NftMinted has copy, drop {
    nft_id: ID,
}

// === Private Initialization ===

fun init(otw: CAR, ctx: &mut TxContext) {
    package::claim_and_keep(otw, ctx);
}

// === Public Functions ===

/// Creates the collection's `Display` and returns it with its capability; the
/// transaction shares the former. `init` cannot do this, since it cannot take
/// the shared `DisplayRegistry`. Aborts unless `publisher` is this package's
/// and no `Display<Car>` exists yet.
public fun new_display(
    registry: &mut DisplayRegistry,
    publisher: &mut Publisher,
    ctx: &mut TxContext,
): (Display<Car>, DisplayCap<Car>) {
    let (mut car_display, car_display_cap) = display_registry::new_with_publisher<Car>(
        registry,
        publisher,
        ctx,
    );

    let keys = vector[b"name", b"description", b"image_url", b"rarity"];
    let templates = vector[b"{name}", b"{description}", b"{image_url}", b"{rarity}"];
    keys.zip_do!(templates, |key, template| {
        car_display.set(&car_display_cap, key.to_string(), template.to_string());
    });

    (car_display, car_display_cap)
}

/// Mints a car and returns it; the transaction decides where it goes, so a
/// PTB can mint and bid in one go.
public fun mint(
    name: String,
    description: String,
    image_url: String,
    rarity: String,
    ctx: &mut TxContext,
): Car {
    let car = Car {
        id: object::new(ctx),
        name,
        description,
        image_url,
        rarity,
    };

    event::emit(NftMinted { nft_id: car.id.to_inner() });

    car
}

// === Test-Only Functions ===

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(CAR {}, ctx);
}

#[test_only]
/// Field snapshot in declaration order, for asserting minted metadata.
public fun metadata(self: &Car): (String, String, String, String) {
    (self.name, self.description, self.image_url, self.rarity)
}
