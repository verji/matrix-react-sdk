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
import { DefaultTagID } from "../../../../src/stores/room-list/models";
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
    let store: RoomListStoreClass;
    /** The order of the Rooms list each time the store said its lists changed, as a list drawing itself reads it. */
    let ordersAnnounced: string[][];

    const namesInRoomsList = (): string[] => store.orderedLists[DefaultTagID.Untagged].map((room) => room.name);
    const onListsUpdate = (): void => {
        ordersAnnounced.push(namesInRoomsList());
    };

    /** A room the user has joined, whose last message came at the given time. */
    const mkRoom = (name: string, lastMessageAt: number): Room => {
        const room = new Room(`!${name}:example.com`, client, userId, {
            pendingEventOrdering: PendingEventOrdering.Detached,
        });
        room.updateMyMembership(KnownMembership.Join);
        room.name = name;
        room.addLiveEvents([
            mkMessage({ room: room.roomId, user: "@other:example.com", msg: "Hello", ts: lastMessageAt, event: true }),
        ]);
        return room;
    };

    /** What viewing a room does to the store: the room keeps its place in its list while it is open. */
    const openRoom = (room: Room): void => {
        // @ts-ignore the store's algorithm is private
        store.algorithm.setStickyRoom(room);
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

        // By activity, the latest first: Charlie, Alpha, Bravo. The client gives them in another order.
        charlie = mkRoom("Charlie", 3000);
        alpha = mkRoom("Alpha", 2000);
        bravo = mkRoom("Bravo", 1000);
        client.getVisibleRooms = jest.fn().mockReturnValue([bravo, charlie, alpha]);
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

            // @ts-ignore the store's trigger is private; it announces only an update that is waiting
            store.updateFn.trigger();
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

    it("keeps the open room open when the store does not know the list", () => {
        openRoom(charlie);

        expect(() => store.setTagSorting("no.such.list", SortAlgorithm.Alphabetic)).toThrow();

        expect(theOpenRoom()).toBe(charlie);
        expect(namesInRoomsList()).toEqual(["Charlie", "Alpha", "Bravo"]);
    });
});
