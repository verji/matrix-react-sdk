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

import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MatrixClient, PendingEventOrdering, Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import RoomSublist from "../../../../../src/components/views/rooms/RoomSublist";
import { NotificationLevel } from "../../../../../src/stores/notifications/NotificationLevel";
import { RoomNotificationStateStore } from "../../../../../src/stores/notifications/RoomNotificationStateStore";
import { ListAlgorithm, SortAlgorithm } from "../../../../../src/stores/room-list/algorithms/models";
import { DefaultTagID } from "../../../../../src/stores/room-list/models";
import RoomListStore, { RoomListStoreClass } from "../../../../../src/stores/room-list/RoomListStore";
import SpaceStore from "../../../../../src/stores/spaces/SpaceStore";
import DMRoomMap from "../../../../../src/utils/DMRoomMap";
import ResizeNotifier from "../../../../../src/utils/ResizeNotifier";
import { flushPromises, mkMessage, stubClient } from "../../../../test-utils";

// VERJI: what the user sees in the Rooms list when they change how it is ordered from its "List options" menu
// (verji/verji-src#2915). The real list over the real store: the tiles must be in the new order at once, with no
// room open, as right after choosing a space, and with a room of the list open.
describe("RoomSublist, when the user changes how the list is ordered", () => {
    const userId = "@user:example.com";
    let client: MatrixClient;
    let charlie: Room;
    let alpha: Room;
    let bravo: Room;
    const store = RoomListStore.instance as RoomListStoreClass;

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

    /** What viewing a room does to the store, and null for viewing none. */
    const openRoom = (room: Room | null): void => {
        // @ts-ignore the store's algorithm is private
        act(() => store.algorithm.setStickyRoom(room));
    };

    const hasUnreadMessages = (room: Room): void => {
        const state = RoomNotificationStateStore.instance.getRoomState(room);
        jest.spyOn(state, "level", "get").mockReturnValue(NotificationLevel.Notification);
    };

    const renderRoomsList = (): HTMLElement =>
        render(
            <RoomSublist
                forRooms={true}
                startAsHidden={false}
                label="Rooms"
                isMinimized={false}
                tagId={DefaultTagID.Untagged}
                resizeNotifier={new ResizeNotifier()}
                alwaysVisible={true}
                forceExpanded={true}
            />,
        ).container;

    const namesOnScreen = (container: HTMLElement): (string | null)[] =>
        Array.from(container.querySelectorAll(".mx_RoomTile_title")).map((title) => title.textContent);

    const chooseInListOptions = (label: string): void => {
        if (!screen.queryByLabelText(label)) {
            fireEvent.click(screen.getByRole("button", { name: "List options" }));
        }
        fireEvent.click(screen.getByLabelText(label));
    };

    beforeEach(async () => {
        localStorage.clear();
        client = stubClient();
        DMRoomMap.makeShared(client);

        // By activity, the latest first: Charlie, Alpha, Bravo. The client gives them in another order.
        charlie = mkRoom("Charlie", 3000);
        alpha = mkRoom("Alpha", 2000);
        bravo = mkRoom("Bravo", 1000);
        const rooms = [bravo, charlie, alpha];
        client.getVisibleRooms = jest.fn().mockReturnValue(rooms);
        client.getRoom = jest.fn().mockImplementation((id) => rooms.find((room) => room.roomId === id) ?? null);
        // The store's space filter lets all three through, as when they are in the selected space.
        jest.spyOn(SpaceStore.instance, "isRoomListedInSpace").mockReturnValue(true);

        await store.makeReady(client);
        // The space filter applies a tick later. That is over before the user opens the menu.
        await flushPromises();
        await flushPromises();

        // The store is one for the whole file: each test starts from no room open, by activity, none put first.
        openRoom(null);
        store.setTagSorting(DefaultTagID.Untagged, SortAlgorithm.Recent);
        store.setListOrder(DefaultTagID.Untagged, ListAlgorithm.Natural);
        store.regenerateAllLists({ trigger: false });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    describe("with no room open", () => {
        it("shows the rooms A-Z at once when A-Z is chosen", () => {
            const container = renderRoomsList();
            expect(namesOnScreen(container)).toEqual(["Charlie", "Alpha", "Bravo"]);

            chooseInListOptions("A-Z");

            expect(namesOnScreen(container)).toEqual(["Alpha", "Bravo", "Charlie"]);
        });

        it("shows the rooms by activity at once when Activity is chosen again", () => {
            const container = renderRoomsList();
            chooseInListOptions("A-Z");

            chooseInListOptions("Activity");

            expect(namesOnScreen(container)).toEqual(["Charlie", "Alpha", "Bravo"]);
        });

        it("shows the unread room first at once when rooms with unread messages are put first", () => {
            hasUnreadMessages(bravo);
            const container = renderRoomsList();
            expect(namesOnScreen(container)).toEqual(["Charlie", "Alpha", "Bravo"]);

            chooseInListOptions("Show rooms with unread messages first");

            expect(namesOnScreen(container)).toEqual(["Bravo", "Charlie", "Alpha"]);
        });
    });

    describe("with the first room of the list open", () => {
        it("shows every room A-Z at once when A-Z is chosen, the open room too", () => {
            const container = renderRoomsList();
            openRoom(charlie);
            expect(namesOnScreen(container)).toEqual(["Charlie", "Alpha", "Bravo"]);

            chooseInListOptions("A-Z");

            expect(namesOnScreen(container)).toEqual(["Alpha", "Bravo", "Charlie"]);
        });
    });
});
