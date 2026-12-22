/*
Copyright 2026 Verji Tech AS

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { MatrixClient, PendingEventOrdering, Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import defaultDispatcher from "../../../../src/dispatcher/dispatcher";
import { NotificationLevel } from "../../../../src/stores/notifications/NotificationLevel";
import { RoomNotificationStateStore } from "../../../../src/stores/notifications/RoomNotificationStateStore";
import { ListAlgorithm, SortAlgorithm } from "../../../../src/stores/room-list/algorithms/models";
import { DefaultTagID, RoomUpdateCause } from "../../../../src/stores/room-list/models";
import { LISTS_UPDATE_EVENT, RoomListStoreClass } from "../../../../src/stores/room-list/RoomListStore";
import SpaceStore from "../../../../src/stores/spaces/SpaceStore";
import DMRoomMap from "../../../../src/utils/DMRoomMap";
import { flushPromises, mkMessage, stubClient } from "../../../test-utils";

// VERJI: a room list is drawn again only when the store says its lists changed, and it then draws the order the
// store holds. A user who changes how a list is ordered must see the new order at once (verji/verji-src#2915):
// with no room open, as right after choosing a space, and with a room open, which must move to its new place.
describe("RoomListStore, when the user changes how a room list is ordered", () => {
    const userId = "@user:example.com";
    let client: MatrixClient;
    let charlie: Room;
    let alpha: Room;
    let bravo: Room;
    let xray: Room;
    let yankee: Room;
    let whiskey: Room;
    let store: RoomListStoreClass;
    /** The order of the Rooms list each time the store said its lists changed, as a list drawing itself reads it. */
    let ordersAnnounced: string[][];

    const namesIn = (tagId: string): string[] => store.orderedLists[tagId].map((room) => room.name);
    const namesInRoomsList = (): string[] => namesIn(DefaultTagID.Untagged);
    const namesInFavourites = (): string[] => namesIn(DefaultTagID.Favourite);
    const onListsUpdate = (): void => {
        ordersAnnounced.push(namesInRoomsList());
    };

    const messageArrives = (room: Room, at: number): void => {
        room.addLiveEvents([
            mkMessage({ room: room.roomId, user: "@other:example.com", msg: "Hello", ts: at, event: true }),
        ]);
    };

    /** A room the user has joined, whose last message came at the given time; a favourite when asked. */
    const mkRoom = (name: string, lastMessageAt: number, favourite = false): Room => {
        const room = new Room(`!${name}:example.com`, client, userId, {
            pendingEventOrdering: PendingEventOrdering.Detached,
        });
        room.updateMyMembership(KnownMembership.Join);
        room.name = name;
        if (favourite) room.tags = { [DefaultTagID.Favourite]: {} };
        messageArrives(room, lastMessageAt);
        return room;
    };

    /** Announces an update that is waiting, as the store does at the end of whatever it handles. */
    const announceWhatIsWaiting = (): void => {
        // @ts-ignore the store's trigger is private
        store.updateFn.trigger();
    };

    /** What viewing a room does to the store: the room keeps its place in its list while it is open. */
    const openRoom = (room: Room): void => {
        // @ts-ignore the store's algorithm is private
        store.algorithm.setStickyRoom(room);
        announceWhatIsWaiting();
        ordersAnnounced = [];
    };

    /** A message arrives in the open room, which would put it first by activity; it keeps its place while open. */
    const messageArrivesInTheOpenRoom = (room: Room): void => {
        messageArrives(room, 9000);
        // @ts-ignore the store's algorithm is private
        store.algorithm.handleRoomUpdate(room, RoomUpdateCause.Timeline);
        announceWhatIsWaiting();
        ordersAnnounced = [];
    };
    // @ts-ignore the store's algorithm is private
    const theOpenRoom = (): Room | null => store.algorithm.stickyRoom;

    const hasUnreadMessages = (room: Room): void => {
        const state = RoomNotificationStateStore.instance.getRoomState(room);
        jest.spyOn(state, "level", "get").mockReturnValue(NotificationLevel.Notification);
    };

    beforeEach(async () => {
        localStorage.clear();
        client = stubClient();
        DMRoomMap.makeShared(client);

        // By activity, the latest first: Charlie, Alpha, Bravo in the Rooms list and Xray, Yankee, Whiskey in
        // Favourites. The client gives them in another order.
        charlie = mkRoom("Charlie", 3000);
        alpha = mkRoom("Alpha", 2000);
        bravo = mkRoom("Bravo", 1000);
        xray = mkRoom("Xray", 3500, true);
        yankee = mkRoom("Yankee", 2500, true);
        whiskey = mkRoom("Whiskey", 1500, true);
        client.getVisibleRooms = jest.fn().mockReturnValue([bravo, whiskey, charlie, yankee, alpha, xray]);
        // The store's space filter lets all three through, as when they are in the selected space.
        jest.spyOn(SpaceStore.instance, "isRoomListedInSpace").mockReturnValue(true);

        store = new RoomListStoreClass(defaultDispatcher);
        await store.makeReady(client);
        // The space filter applies a tick later, and the store says so. That is over before the user sorts.
        await flushPromises();
        await flushPromises();

        ordersAnnounced = [];
        store.on(LISTS_UPDATE_EVENT, onListsUpdate);
    });

    afterEach(() => {
        store.off(LISTS_UPDATE_EVENT, onListsUpdate);
        store.componentWillUnmount();
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it("starts with the rooms sorted by activity, none put first, and no room open", () => {
        expect(store.getTagSorting(DefaultTagID.Untagged)).toBe(SortAlgorithm.Recent);
        expect(store.getListOrder(DefaultTagID.Untagged)).toBe(ListAlgorithm.Natural);
        expect(namesInRoomsList()).toEqual(["Charlie", "Alpha", "Bravo"]);
        expect(namesInFavourites()).toEqual(["Xray", "Yankee", "Whiskey"]);
        expect(theOpenRoom()).toBeNull();
    });

    describe("with no room open", () => {
        it("says once that the lists changed, with the rooms A-Z, when the list is sorted A-Z", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

            expect(ordersAnnounced).toEqual([["Alpha", "Bravo", "Charlie"]]);
        });

        it("says so again, with the rooms by activity, when the list is sorted by activity again", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Recent);

            expect(ordersAnnounced).toEqual([
                ["Alpha", "Bravo", "Charlie"],
                ["Charlie", "Alpha", "Bravo"],
            ]);
        });

        it("says so, with the unread room first, when rooms with unread messages are put first", () => {
            hasUnreadMessages(bravo);

            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Importance);

            expect(ordersAnnounced).toEqual([["Bravo", "Charlie", "Alpha"]]);
        });

        it("says so again, with the unread room back in its place, when they no longer are put first", () => {
            hasUnreadMessages(bravo);

            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Importance);
            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Natural);

            expect(ordersAnnounced).toEqual([
                ["Bravo", "Charlie", "Alpha"],
                ["Charlie", "Alpha", "Bravo"],
            ]);
        });

        it("leaves no update waiting when the store does not know the list", () => {
            expect(() => store.setTagSorting("no.such.list", SortAlgorithm.Alphabetic)).toThrow();

            announceWhatIsWaiting();
            expect(ordersAnnounced).toEqual([]);
        });
    });

    describe.each([
        ["the first room of the list", (): Room => charlie],
        ["a room in the middle of the list", (): Room => alpha],
        ["the last room of the list", (): Room => bravo],
    ])("with %s open", (_which, room) => {
        beforeEach(() => openRoom(room()));

        it("says once that the lists changed, with every room A-Z, when the list is sorted A-Z", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

            expect(ordersAnnounced).toEqual([["Alpha", "Bravo", "Charlie"]]);
            expect(theOpenRoom()).toBe(room());
        });

        it("says so again, with every room by activity, when the list is sorted by activity again", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Recent);

            expect(ordersAnnounced).toEqual([
                ["Alpha", "Bravo", "Charlie"],
                ["Charlie", "Alpha", "Bravo"],
            ]);
            expect(theOpenRoom()).toBe(room());
        });

        it("says so, with the unread room first, when rooms with unread messages are put first", () => {
            hasUnreadMessages(bravo);

            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Importance);

            expect(ordersAnnounced).toEqual([["Bravo", "Charlie", "Alpha"]]);
            expect(theOpenRoom()).toBe(room());
        });
    });

    describe("with a room of another list open, where a message has arrived since", () => {
        beforeEach(() => {
            openRoom(yankee);
            messageArrivesInTheOpenRoom(yankee);
            expect(namesInFavourites()).toEqual(["Xray", "Yankee", "Whiskey"]);
        });

        it("sorts the list A-Z and leaves the open room where it is in its own list", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

            expect(ordersAnnounced).toEqual([["Alpha", "Bravo", "Charlie"]]);
            expect(namesInFavourites()).toEqual(["Xray", "Yankee", "Whiskey"]);
            expect(theOpenRoom()).toBe(yankee);
        });

        it("puts unread rooms first in the list and leaves the open room where it is in its own list", () => {
            hasUnreadMessages(bravo);

            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Importance);

            expect(ordersAnnounced).toEqual([["Bravo", "Charlie", "Alpha"]]);
            expect(namesInFavourites()).toEqual(["Xray", "Yankee", "Whiskey"]);
            expect(theOpenRoom()).toBe(yankee);
        });

        it("moves the open room to its place when its own list is sorted", () => {
            store.setTagSorting(DefaultTagID.Favourite, SortAlgorithm.Alphabetic);

            expect(namesInFavourites()).toEqual(["Whiskey", "Xray", "Yankee"]);
            expect(namesInRoomsList()).toEqual(["Charlie", "Alpha", "Bravo"]);
            expect(theOpenRoom()).toBe(yankee);
        });
    });

    it("moves an open room that the Rooms list draws because no list is for its tag", () => {
        // Another client can give a room a tag that no list is for. The room is then drawn in the Rooms list.
        const delta = mkRoom("Delta", 4000);
        delta.tags = { "u.work": {} };
        client.getVisibleRooms = jest.fn().mockReturnValue([bravo, whiskey, charlie, yankee, alpha, xray, delta]);
        store.regenerateAllLists({ trigger: true });
        expect(store.getTagsForRoom(delta)).toEqual(["u.work"]);
        expect(namesInRoomsList()).toEqual(["Delta", "Charlie", "Alpha", "Bravo"]);
        openRoom(delta);

        store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

        expect(ordersAnnounced).toEqual([["Alpha", "Bravo", "Charlie", "Delta"]]);
        expect(theOpenRoom()).toBe(delta);
    });

    it("changes nothing and leaves no update waiting when the store does not know the list, with a room open", () => {
        openRoom(alpha);
        messageArrivesInTheOpenRoom(alpha);
        expect(namesInRoomsList()).toEqual(["Charlie", "Alpha", "Bravo"]);

        expect(() => store.setTagSorting("no.such.list", SortAlgorithm.Alphabetic)).toThrow();

        expect(theOpenRoom()).toBe(alpha);
        expect(namesInRoomsList()).toEqual(["Charlie", "Alpha", "Bravo"]);
        announceWhatIsWaiting();
        expect(ordersAnnounced).toEqual([]);
    });
});
