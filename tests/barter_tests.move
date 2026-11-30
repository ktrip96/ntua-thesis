#[test_only]
module nft_barter::barter_tests;

use std::{type_name, unit_test::{assert_eq, destroy}};
use sui::{dynamic_field, event, test_scenario::{return_shared, return_to_sender}};
use nft_barter::barter::{Self, BidPlaced, BidAccepted, BidCancelled, BidRejected, NftsEscrowed};
use nft_barter::barter_fixture::{Self as fixture, Helmet, Shield, Sword, alice, bob};

// === Placing ===

#[test]
fun place_shares_a_bid_that_escrows_nfts_of_two_types() {
    let mut f = fixture::start(alice());

    let offer = f.place_bid(2, 1, 0, option::none());

    f.next_tx!(alice(), |f| {
        assert_eq!(f.sword_count(), 0);
        assert_eq!(f.shield_count(), 0);
        let bid = f.take_bid();
        offer.sword_ids().do!(|sword_id| assert!(bid.is_escrowed(sword_id)));
        offer.shield_ids().do!(|shield_id| assert!(bid.is_escrowed(shield_id)));
        return_shared(bid);
    });
    f.end();
}

#[test]
fun place_emits_the_offer_by_type_and_in_total() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());

    let offer = f.place_bid(3, 2, 50, option::some(helmet_id));

    let escrowed = event::events_by_type<NftsEscrowed>();
    assert_eq!(escrowed.length(), 2);
    let (sword_bid_id, sword_type, sword_ids) = escrowed[0].nfts_escrowed_fields();
    let (shield_bid_id, shield_type, shield_ids) = escrowed[1].nfts_escrowed_fields();
    assert_eq!(sword_type, type_name::with_defining_ids<Sword>().into_string());
    assert_eq!(sword_ids, offer.sword_ids());
    assert_eq!(shield_type, type_name::with_defining_ids<Shield>().into_string());
    assert_eq!(shield_ids, offer.shield_ids());

    let placed = event::events_by_type<BidPlaced>();
    assert_eq!(placed.length(), 1);
    let (bid_id, requested_type, offered_count, offered_sui, target) = placed[0].bid_placed_fields();
    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        assert_eq!(object::id(&bid), bid_id);
        return_shared(bid);
    });
    assert_eq!(sword_bid_id, bid_id);
    assert_eq!(shield_bid_id, bid_id);
    assert_eq!(requested_type, type_name::with_defining_ids<Helmet>().into_string());
    assert_eq!(offered_count, 5);
    assert_eq!(offered_sui, 50);
    assert_eq!(target, option::some(helmet_id));
    f.end();
}

#[test, expected_failure(abort_code = barter::EEmptyBid, location = barter)]
fun place_rejects_a_draft_that_offers_nothing() {
    let mut f = fixture::start(alice());

    f.place_bid(0, 0, 0, option::none());

    f.end();
}

#[test, expected_failure(abort_code = barter::ENoNftsToEscrow, location = barter)]
fun escrow_rejects_a_call_without_nfts() {
    let mut f = fixture::start(alice());

    let mut draft = barter::new<Helmet>(f.sui(10), option::none(), f.ctx!());
    draft.escrow<Sword, Helmet>(vector[]);
    draft.place(f.ctx!());

    f.end();
}

#[test]
fun a_bid_of_exactly_the_maximum_is_escrowed_and_released() {
    let mut f = fixture::start(alice());

    let offer = f.place_bid(barter::max_offered_nfts() - 1, 1, 0, option::none());

    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        let release = bid.cancel(f.ctx!());
        f.settle(release, offer);
    });
    f.next_tx!(alice(), |f| assert_eq!(f.sword_count(), barter::max_offered_nfts() - 1));
    f.end();
}

#[test, expected_failure(abort_code = barter::ETooManyOfferedNfts, location = barter)]
fun escrow_rejects_one_nft_more_than_the_maximum() {
    let mut f = fixture::start(alice());

    f.place_bid(barter::max_offered_nfts(), 1, 0, option::none());

    f.end();
}

// === Receipts ===

#[test]
fun place_hands_the_bidder_a_receipt_for_the_bid() {
    let mut f = fixture::start(alice());

    f.place_bid(1, 0, 0, option::none());

    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        let receipt = f.take_receipt();
        assert_eq!(receipt.receipt_bid_id(), object::id(&bid));
        return_to_sender(f.scenario_mut(), receipt);
        return_shared(bid);
    });
    f.next_tx!(bob(), |f| assert!(!f.has_receipt()));
    f.end();
}

#[test]
fun destroy_receipt_deletes_the_receipt_and_the_bidder_can_still_cancel() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(1, 0, 0, option::none());

    f.next_tx!(alice(), |f| f.take_receipt().destroy_receipt());

    f.next_tx!(alice(), |f| {
        assert!(!f.has_receipt());
        let bid = f.take_bid();
        let release = bid.cancel(f.ctx!());
        f.settle(release, offer);
    });
    f.next_tx!(alice(), |f| assert_eq!(f.sword_count(), 1));
    f.end();
}

// === Notices ===

#[test]
fun place_marks_the_targeted_nft_with_a_notice_of_the_bid() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());

    f.place_bid(1, 0, 0, option::some(helmet_id));

    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        let notice = f.take_notice_on(helmet_id);
        assert_eq!(notice.notice_bid_id(), object::id(&bid));
        f.return_notice_to(notice, helmet_id);
        return_shared(bid);
    });
    f.end();
}

#[test]
fun place_leaves_no_notice_for_an_untargeted_bid() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());

    f.place_bid(1, 0, 0, option::none());

    f.next_tx!(alice(), |f| assert!(!f.has_notice_on(helmet_id)));
    f.end();
}

// === Accepting ===

#[test]
fun accept_swaps_an_escrow_of_two_types_for_the_counter_nfts() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(3, 2, 0, option::none());

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let bid_id = object::id(&bid);
        let helmet = f.new_helmet();
        let helmet_id = object::id(&helmet);
        let release = bid.accept(helmet, f.ctx!());
        f.settle(release, offer);
        let accepted = event::events_by_type<BidAccepted>();
        assert_eq!(accepted.length(), 1);
        let (accepted_bid_id, given_nft_id) = accepted[0].bid_accepted_fields();
        assert_eq!(accepted_bid_id, bid_id);
        assert_eq!(given_nft_id, helmet_id);
    });

    f.next_tx!(bob(), |f| {
        assert_eq!(f.sword_count(), 3);
        assert_eq!(f.shield_count(), 2);
        assert!(!f.has_sui());
    });
    f.next_tx!(alice(), |f| assert_eq!(f.helmet_count(), 1));
    assert!(!f.has_bid());
    f.end();
}

#[test]
fun accept_pays_the_escrowed_sui_to_the_acceptor() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(2, 0, 50, option::none());

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let helmet = f.new_helmet();
        let release = bid.accept(helmet, f.ctx!());
        f.settle(release, offer);
    });

    f.next_tx!(bob(), |f| {
        assert_eq!(f.sword_count(), 2);
        assert_eq!(f.sui_received(), 50);
    });
    f.end();
}

#[test]
fun accept_works_for_a_sui_only_offer() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());
    f.place_bid(0, 0, 10, option::some(helmet_id));

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let helmet = f.take_helmet();
        bid.accept(helmet, f.ctx!()).finish(f.ctx!());
    });

    f.next_tx!(bob(), |f| assert_eq!(f.sui_received(), 10));
    f.next_tx!(alice(), |f| assert_eq!(f.helmet_count(), 1));
    f.end();
}

#[test, expected_failure(abort_code = barter::ENotTargetNft, location = barter)]
fun accept_rejects_an_nft_other_than_the_target() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());
    let offer = f.place_bid(1, 0, 0, option::some(helmet_id));

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let other_helmet = f.new_helmet();
        let release = bid.accept(other_helmet, f.ctx!());
        f.settle(release, offer);
    });
    f.end();
}

// === Cancelling ===

#[test]
fun cancel_returns_the_escrow_and_sui_to_the_bidder() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(2, 1, 30, option::none());

    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        let bid_id = object::id(&bid);
        let release = bid.cancel(f.ctx!());
        f.settle(release, offer);
        assert_eq!(event::events_by_type<BidCancelled>().map!(|e| e.bid_cancelled_id()), vector[bid_id]);
    });

    f.next_tx!(alice(), |f| {
        assert_eq!(f.sword_count(), 2);
        assert_eq!(f.shield_count(), 1);
        assert_eq!(f.sui_received(), 30);
    });
    assert!(!f.has_bid());
    f.end();
}

#[test, expected_failure(abort_code = barter::ENotBidder, location = barter)]
fun cancel_rejects_anyone_but_the_bidder() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(1, 0, 0, option::none());

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let release = bid.cancel(f.ctx!());
        f.settle(release, offer);
    });
    f.end();
}

// === Rejecting ===

#[test]
fun reject_returns_the_escrow_to_the_bidder_whoever_delivers_it() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());
    let offer = f.place_bid(3, 1, 5, option::some(helmet_id));

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let bid_id = object::id(&bid);
        let helmet = f.take_helmet();
        let (release, helmet) = bid.reject(helmet);
        f.settle(release, offer);
        return_to_sender(f.scenario_mut(), helmet);
        assert_eq!(event::events_by_type<BidRejected>().map!(|e| e.bid_rejected_id()), vector[bid_id]);
    });

    f.next_tx!(alice(), |f| {
        assert_eq!(f.sword_count(), 3);
        assert_eq!(f.shield_count(), 1);
        assert_eq!(f.sui_received(), 5);
    });
    f.next_tx!(bob(), |f| {
        assert_eq!(f.helmet_count(), 1);
        assert_eq!(f.sword_count(), 0);
    });
    assert!(!f.has_bid());
    f.end();
}

#[test, expected_failure(abort_code = barter::EBidNotTargeted, location = barter)]
fun reject_rejects_an_untargeted_bid() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(1, 0, 0, option::none());

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let helmet = f.new_helmet();
        let (release, helmet) = bid.reject(helmet);
        f.settle(release, offer);
        destroy(helmet);
    });
    f.end();
}

#[test, expected_failure(abort_code = barter::ENotTargetNftOwner, location = barter)]
fun reject_rejects_a_different_nft_than_the_target() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());
    let offer = f.place_bid(1, 0, 0, option::some(helmet_id));

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let other_helmet = f.new_helmet();
        let (release, other_helmet) = bid.reject(other_helmet);
        f.settle(release, offer);
        destroy(other_helmet);
    });
    f.end();
}

// === Releasing ===

#[test, expected_failure(abort_code = barter::EEscrowNotEmpty, location = barter)]
fun finish_rejects_a_release_with_nfts_still_escrowed() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(2, 1, 0, option::none());

    f.next_tx!(bob(), |f| {
        let bid = f.take_bid();
        let helmet = f.new_helmet();
        let mut release = bid.accept(helmet, f.ctx!());
        release.deliver<Sword>(offer.sword_ids());
        release.finish(f.ctx!());
    });
    f.end();
}

#[test, expected_failure(abort_code = dynamic_field::EFieldTypeMismatch, location = dynamic_field)]
fun deliver_rejects_the_wrong_type_for_an_escrowed_nft() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(1, 0, 0, option::none());

    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        let mut release = bid.cancel(f.ctx!());
        release.deliver<Shield>(offer.sword_ids());
        release.finish(f.ctx!());
    });
    f.end();
}

#[test, expected_failure(abort_code = dynamic_field::EFieldDoesNotExist, location = dynamic_field)]
fun deliver_rejects_an_nft_the_bid_does_not_escrow() {
    let mut f = fixture::start(alice());
    let offer = f.place_bid(1, 0, 0, option::none());
    let helmet_id = f.helmet_owned_by(bob());

    f.next_tx!(alice(), |f| {
        let bid = f.take_bid();
        let mut release = bid.cancel(f.ctx!());
        release.deliver<Sword>(vector[helmet_id]);
        f.settle(release, offer);
    });
    f.end();
}

// === Lifecycle Across Owners ===

#[test]
fun a_bid_follows_the_target_nft_to_its_new_owner() {
    let mut f = fixture::start(alice());
    let helmet_id = f.helmet_owned_by(bob());
    let offer = f.place_bid(1, 1, 0, option::some(helmet_id));

    // Bob gives the helmet away; Carol, its new owner, can accept the bid.
    let carol = @0xCA201;
    f.next_tx!(bob(), |f| transfer::public_transfer(f.take_helmet(), carol));
    f.next_tx!(carol, |f| {
        let bid = f.take_bid();
        let helmet = f.take_helmet();
        let release = bid.accept(helmet, f.ctx!());
        f.settle(release, offer);
    });

    f.next_tx!(carol, |f| {
        assert_eq!(f.sword_count(), 1);
        assert_eq!(f.shield_count(), 1);
    });
    f.next_tx!(alice(), |f| assert_eq!(f.helmet_count(), 1));
    f.end();
}
