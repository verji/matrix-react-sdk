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

// VERJI: a space lists only the rooms directly in it, and a room opened from elsewhere opens in the space it sits in.
// These tests use the real SpaceStore and SpaceFilterCondition on a three-level tree: Root > Sub > Leaf.

import { mocked } from "jest-mock";
import { EventType, Room, RoomStateEvent } from "matrix-js-sdk/src/matrix";

import SpaceStore from "../../../src/stores/spaces/SpaceStore";
import { MetaSpace } from "../../../src/stores/spaces";
import { SpaceFilterCondition } from "../../../src/stores/room-list/filters/SpaceFilterCondition";
import { FILTER_CHANGED } from "../../../src/stores/room-list/filters/IFilterCondition";
import { SpaceNotificationState } from "../../../src/stores/notifications/SpaceNotificationState";
import * as testUtils from "../../test-utils";
import { mkEvent, stubClient } from "../../test-utils";
import DMRoomMap from "../../../src/utils/DMRoomMap";
import SettingsStore from "../../../src/settings/SettingsStore";
import { SettingLevel } from "../../../src/settings/SettingLevel";
import { MatrixClientPeg } from "../../../src/MatrixClientPeg";
import defaultDispatcher from "../../../src/dispatcher/dispatcher";
import { Action } from "../../../src/dispatcher/actions";

jest.useFakeTimers();

const dmRoomId = "!dm:server";
// @ts-ignore
DMRoomMap.sharedInstance = {
    getUserIdForRoomId: jest.fn((roomId: string) => (roomId === dmRoomId ? "@partner:server" : undefined)),
    getDMRoomsForUserId: jest.fn(() => []),
};

describe("A space lists only the rooms directly in it (VERJI)", () => {
    stubClient();
    const store = SpaceStore.instance;
    const client = MatrixClientPeg.safeGet();
    let rooms: Room[] = [];
    const mkRoom = (roomId: string): Room => testUtils.mkRoom(client, roomId, rooms);
    const mkSpace = (spaceId: string, children: string[] = []): Room =>
        testUtils.mkSpace(client, spaceId, rooms, children);

    const root = "!root:server";
    const sub = "!sub:server";
    const leaf = "!leaf:server";
    const rootRoom = "!room-in-root:server";
    const subRoom = "!room-in-sub:server";
    const leafRoom = "!room-in-leaf:server";

    const run = async (): Promise<void> => {
        mocked(client).getRoom.mockImplementation((roomId) => rooms.find((room) => room.roomId === roomId) || null);
        mocked(client).getRoomUpgradeHistory.mockImplementation((roomId) => {
            const room = rooms.find((room) => room.roomId === roomId);
            return room ? [room] : [];
        });
        await testUtils.setupAsyncStoreWithClient(store, client);
        jest.runOnlyPendingTimers();
    };

    // Root holds rootRoom and Sub; Sub holds subRoom and Leaf; Leaf holds leafRoom, plus any extra rooms given
    const buildTree = async (leafExtras: string[] = []): Promise<void> => {
        [rootRoom, subRoom, leafRoom, ...leafExtras].forEach(mkRoom);
        mkSpace(leaf, [leafRoom, ...leafExtras]);
        mkSpace(sub, [subRoom, leaf]);
        mkSpace(root, [rootRoom, sub]);
    };

    // Sets the space's m.space.child events - `children` present, `removed` removed (an event without `via`, as
    // Matrix removes a child) - and delivers the last one as sync would
    const setChildren = (spaceId: string, children: string[], removed: string[] = []): void => {
        const mkChildEvent = (id: string, content: object): ReturnType<typeof mkEvent> =>
            mkEvent({
                event: true,
                type: EventType.SpaceChild,
                room: spaceId,
                user: client.getUserId()!,
                skey: id,
                content,
                ts: Date.now(),
            });
        const events = [
            ...children.map((id) => mkChildEvent(id, { via: [] })),
            ...removed.map((id) => mkChildEvent(id, {})),
        ];
        const space = client.getRoom(spaceId)!;
        mocked(space.currentState).getStateEvents.mockImplementation(testUtils.mockStateEventImplementation(events));
        client.emit(RoomStateEvent.Events, events[events.length - 1], space.currentState, null);
    };

    const filterFor = (space: string): SpaceFilterCondition => {
        const filter = new SpaceFilterCondition();
        filter.updateSpace(space);
        jest.runOnlyPendingTimers();
        return filter;
    };
    const visible = (filter: SpaceFilterCondition, roomId: string): boolean =>
        filter.isVisible(client.getRoom(roomId)!);

    const viewRoom = (roomId: string): void =>
        defaultDispatcher.dispatch({ action: Action.ViewRoom, room_id: roomId }, true);

    let viewedRoomIds: string[] = [];
    let dispatcherRef: string;

    beforeEach(async () => {
        jest.runOnlyPendingTimers();
        mocked(client).getVisibleRooms.mockReturnValue((rooms = []));
        await SettingsStore.setValue("Spaces.enabledMetaSpaces", null, SettingLevel.DEVICE, {
            [MetaSpace.Home]: true,
            [MetaSpace.Favourites]: true,
            [MetaSpace.People]: true,
            [MetaSpace.Orphans]: true,
        });
        viewedRoomIds = [];
        dispatcherRef = defaultDispatcher.register((payload) => {
            if (payload.action === Action.ViewRoom) viewedRoomIds.push(payload.room_id);
        });
    });

    afterEach(async () => {
        defaultDispatcher.unregister(dispatcherRef);
        localStorage.clear();
        await testUtils.resetAsyncStoreWithClient(store);
    });

    describe("the room list of a space", () => {
        it("shows only the rooms directly in the space, at every level", async () => {
            await buildTree();
            await run();

            const rootList = filterFor(root);
            expect(visible(rootList, rootRoom)).toBe(true);
            expect(visible(rootList, subRoom)).toBe(false);
            expect(visible(rootList, leafRoom)).toBe(false);

            const subList = filterFor(sub);
            expect(visible(subList, rootRoom)).toBe(false);
            expect(visible(subList, subRoom)).toBe(true);
            expect(visible(subList, leafRoom)).toBe(false);

            const leafList = filterFor(leaf);
            expect(visible(leafList, subRoom)).toBe(false);
            expect(visible(leafList, leafRoom)).toBe(true);
        });

        it("updates when a room is moved from the space into a space below it", async () => {
            await buildTree();
            await run();
            const rootList = filterFor(root);
            const emitSpy = jest.spyOn(rootList, "emit");

            setChildren(root, [sub], [rootRoom]);
            setChildren(sub, [subRoom, leaf, rootRoom]);
            jest.runOnlyPendingTimers();

            expect(emitSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(visible(rootList, rootRoom)).toBe(false);
            expect(visible(filterFor(sub), rootRoom)).toBe(true);
        });

        it("leaves the badges of a space counting the rooms below it", async () => {
            await buildTree();
            await run();

            const badgeRooms = store.getNotificationState(root).rooms.map((room) => room.roomId);
            expect(badgeRooms).toEqual(expect.arrayContaining([rootRoom, subRoom, leafRoom]));
        });
    });

    describe("opening a room", () => {
        it("switches to the space the room is directly in when it sits further down", async () => {
            await buildTree();
            await run();
            store.setActiveSpace(root, false);

            viewRoom(leafRoom);

            expect(store.activeSpace).toBe(leaf);
        });

        it("stays in the space when the room is directly in it", async () => {
            await buildTree();
            await run();
            store.setActiveSpace(sub, false);

            viewRoom(subRoom);

            expect(store.activeSpace).toBe(sub);
        });

        it("prefers the room's space inside the selected space when the room is in several", async () => {
            // the shared room also sits in a space of another tree, whose id sorts first
            const shared = "!shared:server";
            const otherSub = "!a-other-sub:server";
            const otherRoot = "!b-other-root:server";
            await buildTree([shared]);
            mkSpace(otherSub, [shared]);
            mkSpace(otherRoot, [otherSub]);
            await run();

            store.setActiveSpace(root, false);
            viewRoom(shared);
            expect(store.activeSpace).toBe(leaf);

            store.setActiveSpace(otherRoot, false);
            viewRoom(shared);
            expect(store.activeSpace).toBe(otherSub);
        });
    });

    describe("selecting a space", () => {
        it("does not reopen a remembered room that sits further down, but shows the space's home", async () => {
            await buildTree();
            await run();
            store.setActiveSpace(sub, false);
            localStorage.setItem(`mx_space_context_${root}`, leafRoom);

            store.setActiveSpace(root);
            jest.runOnlyPendingTimers();

            expect(viewedRoomIds).toEqual([root]);
            expect(store.activeSpace).toBe(root);
        });

        it("reopens a remembered room that is directly in the space", async () => {
            await buildTree();
            await run();
            store.setActiveSpace(sub, false);
            localStorage.setItem(`mx_space_context_${root}`, rootRoom);

            store.setActiveSpace(root);
            jest.runOnlyPendingTimers();

            expect(viewedRoomIds).toEqual([rootRoom]);
            expect(store.activeSpace).toBe(root);
        });
    });

    describe("clicking a space's unread badge", () => {
        let notificationStateSpy: jest.SpyInstance | undefined;
        const firstUnread = (roomId: string): void => {
            notificationStateSpy = jest.spyOn(store, "getNotificationState").mockReturnValue({
                getFirstRoomWithNotifications: () => roomId,
            } as unknown as SpaceNotificationState);
        };

        afterEach(() => {
            notificationStateSpy?.mockRestore();
            notificationStateSpy = undefined;
        });

        it("opens an unread room further down in the space it is directly in", async () => {
            await buildTree();
            await run();
            firstUnread(leafRoom);

            store.setActiveRoomInSpace(root);
            jest.runOnlyPendingTimers();

            expect(store.activeSpace).toBe(leaf);
            expect(viewedRoomIds).toEqual([leafRoom]);
        });

        it("keeps the space for an unread DM, which the space's People list shows", async () => {
            mkRoom(dmRoomId);
            await buildTree();
            await run();
            firstUnread(dmRoomId);

            store.setActiveRoomInSpace(root);
            jest.runOnlyPendingTimers();

            expect(store.activeSpace).toBe(root);
            expect(viewedRoomIds).toEqual([dmRoomId]);
        });
    });
});
