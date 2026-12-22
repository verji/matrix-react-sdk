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
import { ListAlgorithm, SortAlgorithm } from "../../../../src/stores/room-list/algorithms/models";
import { DefaultTagID } from "../../../../src/stores/room-list/models";
import { LISTS_UPDATE_EVENT, RoomListStoreClass } from "../../../../src/stores/room-list/RoomListStore";
import SpaceStore from "../../../../src/stores/spaces/SpaceStore";
import DMRoomMap from "../../../../src/utils/DMRoomMap";
import { flushPromises, stubClient } from "../../../test-utils";

// VERJI: a room list is drawn again only when the store says its lists changed. A user who changes how a list is
// sorted must see the new order at once, also when no room is open, as right after choosing a space.
describe("RoomListStore, when the user changes how a room list is sorted", () => {
    const userId = "@user:example.com";
    let client: MatrixClient;
    let rooms: Room[];
    let store: RoomListStoreClass;
    let onListsUpdate: jest.Mock;
    /** The order of the Rooms list each time the store said its lists changed, as a list drawing itself reads it. */
    let namesWhenToldOfAChange: string[][];

    const namesInRoomsList = (): string[] => store.orderedLists[DefaultTagID.Untagged].map((room) => room.name);

    const openRoom = (room: Room): void => {
        // @ts-ignore the store's algorithm is private; this is what viewing a room does to it
        store.algorithm.setStickyRoom(room);
    };

    beforeEach(async () => {
        localStorage.clear();
        client = stubClient();
        DMRoomMap.makeShared(client);

        // The store lists the rooms in this order while they are sorted by activity, as none has any.
        rooms = ["Charlie", "Alpha", "Bravo"].map((name) => {
            const room = new Room(`!${name}:example.com`, client, userId, {
                pendingEventOrdering: PendingEventOrdering.Detached,
            });
            room.updateMyMembership(KnownMembership.Join);
            room.name = name;
            return room;
        });
        client.getVisibleRooms = jest.fn().mockReturnValue(rooms);
        // The store lists the rooms of the selected space, and all three are in it.
        jest.spyOn(SpaceStore.instance, "isRoomListedInSpace").mockReturnValue(true);

        store = new RoomListStoreClass(defaultDispatcher);
        await store.makeReady(client);
        // The space filter applies a tick later, and the store says so. That is over before the user sorts.
        await flushPromises();
        await flushPromises();

        namesWhenToldOfAChange = [];
        onListsUpdate = jest.fn(() => namesWhenToldOfAChange.push(namesInRoomsList()));
        store.on(LISTS_UPDATE_EVENT, onListsUpdate);
    });

    afterEach(() => {
        store.off(LISTS_UPDATE_EVENT, onListsUpdate);
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it("starts with the rooms sorted by activity and no room open", () => {
        expect(store.getTagSorting(DefaultTagID.Untagged)).toBe(SortAlgorithm.Recent);
        expect(namesInRoomsList()).toEqual(["Charlie", "Alpha", "Bravo"]);
        // @ts-ignore the store's algorithm is private
        expect(store.algorithm.stickyRoom).toBeNull();
    });

    describe("with no room open", () => {
        it("says the lists changed when a list is sorted A-Z", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

            expect(namesWhenToldOfAChange).toEqual([["Alpha", "Bravo", "Charlie"]]);
        });

        it("says the lists changed when a list is sorted by activity again", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Recent);

            expect(onListsUpdate).toHaveBeenCalledTimes(2);
        });

        it("says the lists changed when rooms with unread messages are put first, and when they no longer are", () => {
            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Importance);
            expect(onListsUpdate).toHaveBeenCalledTimes(1);

            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Natural);
            expect(onListsUpdate).toHaveBeenCalledTimes(2);
        });
    });

    describe("with a room open", () => {
        beforeEach(() => {
            openRoom(rooms[0]);
            onListsUpdate.mockClear();
        });

        it("says the lists changed once when a list is sorted A-Z", () => {
            store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Alphabetic);

            expect(onListsUpdate).toHaveBeenCalledTimes(1);
            expect(store.getTagSorting(DefaultTagID.Untagged)).toBe(SortAlgorithm.Alphabetic);
        });

        it("says the lists changed once when rooms with unread messages are put first", () => {
            store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Importance);

            expect(onListsUpdate).toHaveBeenCalledTimes(1);
        });
    });
});
