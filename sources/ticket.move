/// The Tickets demo collection: freely mintable collectibles with wallet `Display`.
/// Metadata is caller supplied and deliberately unvalidated.
module nft_barter::ticket;

use std::string::String;
use sui::{display, event, package};

// === Public Structs ===

/// One-time witness; claims the `Publisher` that owns the `Display`.
public struct TICKET has drop {}

/// A ticket collectible. `barter` never names this type: it trades any
/// `key + store` object.
public struct Ticket has key, store {
    id: UID,
    name: String,
    description: String,
    image_url: String,
    rarity: String,
}

/// A new ticket exists. Lets clients discover the collection without an indexer.
public struct NftMinted has copy, drop {
    nft_id: ID,
}

// === Private Initialization ===

fun init(otw: TICKET, ctx: &mut TxContext) {
    let publisher = package::claim(otw, ctx);

    let mut ticket_display = display::new_with_fields<Ticket>(
        &publisher,
        vector[b"name", b"description", b"image_url", b"rarity"].map!(|key| key.to_string()),
        vector[b"{name}", b"{description}", b"{image_url}", b"{rarity}"].map!(
            |template| template.to_string(),
        ),
        ctx,
    );
    ticket_display.update_version();

    transfer::public_transfer(publisher, ctx.sender());
    transfer::public_transfer(ticket_display, ctx.sender());
}

// === Public Functions ===

/// Mints a ticket and returns it; the transaction decides where it goes, so a
/// PTB can mint and bid in one go.
public fun mint(
    name: String,
    description: String,
    image_url: String,
    rarity: String,
    ctx: &mut TxContext,
): Ticket {
    let ticket = Ticket {
        id: object::new(ctx),
        name,
        description,
        image_url,
        rarity,
    };

    event::emit(NftMinted { nft_id: ticket.id.to_inner() });

    ticket
}

// === Test-Only Functions ===

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(TICKET {}, ctx);
}

#[test_only]
/// Field snapshot in declaration order, for asserting minted metadata.
public fun metadata(self: &Ticket): (String, String, String, String) {
    (self.name, self.description, self.image_url, self.rarity)
}
