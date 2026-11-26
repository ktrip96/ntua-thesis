#[test_only]
module nft_barter::collection_tests;

use std::{string::String, unit_test::{assert_eq, destroy}};
use sui::{display::Display, event, package::Publisher, test_scenario as ts};
use nft_barter::{barter, car::{Self, Car}, house::{Self, House}, ticket::{Self, Ticket}};

const ALICE: address = @0xA11CE;
const BOB: address = @0xB0B;

// === Minting ===

#[test]
fun car_mint_returns_a_car_with_the_given_metadata() {
    let mut scenario = ts::begin(ALICE);
    let car = new_car(b"Rare Supercar", b"rare", scenario.ctx());

    let (name, description, image_url, rarity) = car.metadata();
    assert_eq!(name, b"Rare Supercar".to_string());
    assert_eq!(description, b"Rare Supercar description".to_string());
    assert_eq!(image_url, b"https://example.com/Rare Supercar.png".to_string());
    assert_eq!(rarity, b"rare".to_string());
    assert_eq!(event::events_by_type<car::NftMinted>().length(), 1);

    destroy(car);
    scenario.end();
}

#[test]
fun house_mint_returns_a_house_with_the_given_metadata() {
    let mut scenario = ts::begin(ALICE);
    let house = new_house(b"Common Cottage", b"common", scenario.ctx());

    let (name, description, image_url, rarity) = house.metadata();
    assert_eq!(name, b"Common Cottage".to_string());
    assert_eq!(description, b"Common Cottage description".to_string());
    assert_eq!(image_url, b"https://example.com/Common Cottage.png".to_string());
    assert_eq!(rarity, b"common".to_string());
    assert_eq!(event::events_by_type<house::NftMinted>().length(), 1);

    destroy(house);
    scenario.end();
}

#[test]
fun ticket_mint_returns_a_ticket_with_the_given_metadata() {
    let mut scenario = ts::begin(ALICE);
    let ticket = new_ticket(b"Uncommon Concert Ticket", b"uncommon", scenario.ctx());

    let (name, description, image_url, rarity) = ticket.metadata();
    assert_eq!(name, b"Uncommon Concert Ticket".to_string());
    assert_eq!(description, b"Uncommon Concert Ticket description".to_string());
    assert_eq!(image_url, b"https://example.com/Uncommon Concert Ticket.png".to_string());
    assert_eq!(rarity, b"uncommon".to_string());
    assert_eq!(event::events_by_type<ticket::NftMinted>().length(), 1);

    destroy(ticket);
    scenario.end();
}

// === Initialization ===

#[test]
fun car_init_hands_the_publisher_and_display_to_the_deployer() {
    let mut scenario = ts::begin(ALICE);
    car::init_for_testing(scenario.ctx());

    scenario.next_tx(ALICE);
    assert!(scenario.has_most_recent_for_sender<Publisher>());
    assert!(scenario.has_most_recent_for_sender<Display<Car>>());

    scenario.end();
}

#[test]
fun house_init_hands_the_publisher_and_display_to_the_deployer() {
    let mut scenario = ts::begin(ALICE);
    house::init_for_testing(scenario.ctx());

    scenario.next_tx(ALICE);
    assert!(scenario.has_most_recent_for_sender<Publisher>());
    assert!(scenario.has_most_recent_for_sender<Display<House>>());

    scenario.end();
}

#[test]
fun ticket_init_hands_the_publisher_and_display_to_the_deployer() {
    let mut scenario = ts::begin(ALICE);
    ticket::init_for_testing(scenario.ctx());

    scenario.next_tx(ALICE);
    assert!(scenario.has_most_recent_for_sender<Publisher>());
    assert!(scenario.has_most_recent_for_sender<Display<Ticket>>());

    scenario.end();
}

// === Bartering Across Collections ===

#[test]
fun two_houses_can_be_bartered_for_one_car_in_a_single_ptb_style_flow() {
    let mut scenario = ts::begin(BOB);
    let supercar = new_car(b"Rare Supercar", b"rare", scenario.ctx());
    transfer::public_transfer(supercar, BOB);

    // Alice mints and bids in one transaction, as a PTB would.
    scenario.next_tx(ALICE);
    let ctx = scenario.ctx();
    let offered = vector[
        new_house(b"Common Cottage", b"common", ctx),
        new_house(b"Uncommon Townhouse", b"uncommon", ctx),
    ];
    barter::place_bid<House, Car>(offered, sui::coin::zero(ctx), 1, option::none(), ctx);

    scenario.next_tx(BOB);
    let bid: barter::Bid<House, Car> = scenario.take_shared();
    let supercar: Car = scenario.take_from_sender();
    bid.accept_bid(vector[supercar], scenario.ctx());

    scenario.next_tx(BOB);
    assert_eq!(scenario.ids_for_sender<House>().length(), 2);
    assert_eq!(scenario.ids_for_sender<Car>().length(), 0);
    scenario.next_tx(ALICE);
    assert_eq!(scenario.ids_for_sender<Car>().length(), 1);
    assert_eq!(scenario.ids_for_sender<House>().length(), 0);
    scenario.end();
}

// === Test-Only Functions ===

fun new_car(name: vector<u8>, rarity: vector<u8>, ctx: &mut TxContext): Car {
    car::mint(name.to_string(), description_of(name), image_url_of(name), rarity.to_string(), ctx)
}

fun new_house(name: vector<u8>, rarity: vector<u8>, ctx: &mut TxContext): House {
    house::mint(name.to_string(), description_of(name), image_url_of(name), rarity.to_string(), ctx)
}

fun new_ticket(name: vector<u8>, rarity: vector<u8>, ctx: &mut TxContext): Ticket {
    ticket::mint(name.to_string(), description_of(name), image_url_of(name), rarity.to_string(), ctx)
}

fun description_of(name: vector<u8>): String {
    let mut description = name;
    description.append(b" description");

    description.to_string()
}

fun image_url_of(name: vector<u8>): String {
    let mut image_url = b"https://example.com/";
    image_url.append(name);
    image_url.append(b".png");

    image_url.to_string()
}
