#[test_only]
module demo_collections::collection_tests;

use std::{string::String, unit_test::{assert_eq, destroy}};
use sui::{display_registry::DisplayRegistry, event, package::Publisher, test_scenario as ts};
use demo_collections::{car::{Self, Car}, house::{Self, House}, ticket::{Self, Ticket}};

const ALICE: address = @0xA11CE;
const DISPLAY_KEYS: vector<vector<u8>> = vector[b"name", b"description", b"image_url", b"rarity"];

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

// === Display ===

#[test]
fun car_display_is_created_by_the_deployer_with_the_four_fields() {
    let mut scenario = ts::begin(ALICE);
    scenario.create_system_objects();
    car::init_for_testing(scenario.ctx());

    scenario.next_tx(ALICE);
    let mut registry: DisplayRegistry = scenario.take_shared();
    let mut publisher: Publisher = scenario.take_from_sender();
    let (car_display, car_display_cap) = car::new_display(
        &mut registry,
        &mut publisher,
        scenario.ctx(),
    );

    assert_eq!(car_display.fields().length(), 4);
    DISPLAY_KEYS.do!(|key| {
        assert_eq!(*car_display.fields().get(&key.to_string()), template_of(key));
    });
    assert_eq!(car_display.cap_id(), option::some(object::id(&car_display_cap)));

    car_display.share();
    transfer::public_transfer(car_display_cap, ALICE);
    scenario.return_to_sender(publisher);
    ts::return_shared(registry);
    scenario.end();
}

#[test]
fun house_display_is_created_by_the_deployer_with_the_four_fields() {
    let mut scenario = ts::begin(ALICE);
    scenario.create_system_objects();
    house::init_for_testing(scenario.ctx());

    scenario.next_tx(ALICE);
    let mut registry: DisplayRegistry = scenario.take_shared();
    let mut publisher: Publisher = scenario.take_from_sender();
    let (house_display, house_display_cap) = house::new_display(
        &mut registry,
        &mut publisher,
        scenario.ctx(),
    );

    assert_eq!(house_display.fields().length(), 4);
    DISPLAY_KEYS.do!(|key| {
        assert_eq!(*house_display.fields().get(&key.to_string()), template_of(key));
    });
    assert_eq!(house_display.cap_id(), option::some(object::id(&house_display_cap)));

    house_display.share();
    transfer::public_transfer(house_display_cap, ALICE);
    scenario.return_to_sender(publisher);
    ts::return_shared(registry);
    scenario.end();
}

#[test]
fun ticket_display_is_created_by_the_deployer_with_the_four_fields() {
    let mut scenario = ts::begin(ALICE);
    scenario.create_system_objects();
    ticket::init_for_testing(scenario.ctx());

    scenario.next_tx(ALICE);
    let mut registry: DisplayRegistry = scenario.take_shared();
    let mut publisher: Publisher = scenario.take_from_sender();
    let (ticket_display, ticket_display_cap) = ticket::new_display(
        &mut registry,
        &mut publisher,
        scenario.ctx(),
    );

    assert_eq!(ticket_display.fields().length(), 4);
    DISPLAY_KEYS.do!(|key| {
        assert_eq!(*ticket_display.fields().get(&key.to_string()), template_of(key));
    });
    assert_eq!(ticket_display.cap_id(), option::some(object::id(&ticket_display_cap)));

    ticket_display.share();
    transfer::public_transfer(ticket_display_cap, ALICE);
    scenario.return_to_sender(publisher);
    ts::return_shared(registry);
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

/// The template every display key maps to: the field of the same name.
fun template_of(key: vector<u8>): String {
    let mut template = b"{";
    template.append(key);
    template.append(b"}");

    template.to_string()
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
