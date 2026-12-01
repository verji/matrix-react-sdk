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

// VERJI: a space lists only the rooms directly in it, and invites to rooms below it, and a room opened from elsewhere
// opens in a space that lists it.
// These tests use the real SpaceStore and SpaceFilterCondition on a three-level tree: Root > Sub > Leaf.

import { mocked } from "jest-mock";
import { ClientEvent, EventType, MatrixEvent, Room, RoomEvent, RoomStateEvent } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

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
import { UIFeature } from "../../../src/settings/UIFeature";
import { MatrixClientPeg } from "../../../src/MatrixClientPeg";
import defaultDispatcher from "../../../src/dispatcher/dispatcher";
import { Action } from "../../../src/dispatcher/actions";
import { SdkContextClass } from "../../../src/contexts/SDKContext";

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
    // Matrix removes a child) - without delivering them, and returns the last one
    const mockChildren = (spaceId: string, children: string[], removed: string[] = []): MatrixEvent => {
        const mkChildEvent = (id: string, content: object): MatrixEvent =>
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
        return events[events.length - 1];
    };
    // ... and delivers the last one as sync would
    const deliver = (spaceId: string, event: MatrixEvent): void => {
        client.emit(RoomStateEvent.Events, event, client.getRoom(spaceId)!.currentState, null);
    };
    const setChildren = (spaceId: string, children: string[], removed: string[] = []): void =>
        deliver(spaceId, mockChildren(spaceId, children, removed));

    // Gives a room an m.space.parent event naming the space
    const setParent = (roomId: string, spaceId: string, canonical: boolean): void => {
        mocked(client.getRoom(roomId)!.currentState).getStateEvents.mockImplementation(
            testUtils.mockStateEventImplementation([
                mkEvent({
                    event: true,
                    type: EventType.SpaceParent,
                    room: roomId,
                    user: client.getUserId()!,
                    skey: spaceId,
                    content: canonical ? { via: [], canonical: true } : { via: [] },
                    ts: Date.now(),
                }),
            ]),
        );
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

    // the user is invited to the room, not in it
    const invited = "!invited:server";
    const markInvited = (roomId: string): void => {
        mocked(client.getRoom(roomId)!.getMyMembership).mockReturnValue(KnownMembership.Invite);
    };
    // the user accepts the invite, as sync reports it
    const accept = (roomId: string): void => {
        const room = client.getRoom(roomId)!;
        mocked(room.getMyMembership).mockReturnValue(KnownMembership.Join);
        client.emit(RoomEvent.MyMembership, room, KnownMembership.Join, KnownMembership.Invite);
        jest.runOnlyPendingTimers();
    };

    let viewedRoomIds: string[] = [];
    let dispatcherRef: string;

    beforeEach(async () => {
        jest.runOnlyPendingTimers();
        mocked(client).getVisibleRooms.mockReturnValue((rooms = []));
        mocked(client).getRoom.mockImplementation((roomId) => rooms.find((room) => room.roomId === roomId) || null);
        mocked(client).getRoomUpgradeHistory.mockImplementation((roomId) => {
            const room = rooms.find((room) => room.roomId === roomId);
            return room ? [room] : [];
        });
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
            // added below first, so the rooms under Root as a whole never change: only its own rooms do
            setChildren(sub, [subRoom, leaf, rootRoom]);
            jest.runOnlyPendingTimers();
            const emitSpy = jest.spyOn(rootList, "emit");

            setChildren(root, [sub], [rootRoom]);
            jest.runOnlyPendingTimers();

            expect(emitSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(visible(rootList, rootRoom)).toBe(false);
            expect(visible(filterFor(sub), rootRoom)).toBe(true);
        });

        it("updates when a room is moved into a space below it in one sync", async () => {
            await buildTree();
            await run();
            const rootList = filterFor(root);
            const emitSpy = jest.spyOn(rootList, "emit");

            mockChildren(root, [sub], [rootRoom]);
            deliver(sub, mockChildren(sub, [subRoom, leaf, rootRoom]));
            jest.runOnlyPendingTimers();

            expect(emitSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(visible(rootList, rootRoom)).toBe(false);
        });

        it("shows an invite to a room further down in every space above it", async () => {
            await buildTree([invited]);
            markInvited(invited);
            await run();

            expect(visible(filterFor(root), invited)).toBe(true);
            expect(visible(filterFor(sub), invited)).toBe(true);
            expect(visible(filterFor(leaf), invited)).toBe(true);
            // the joined rooms beside it stay in their own space
            expect(visible(filterFor(root), leafRoom)).toBe(false);
        });

        it("adds a new invite further down to the lists of the spaces above it", async () => {
            await buildTree();
            // Leaf already names the room as a child; the room itself arrives later, as an invite
            mockChildren(leaf, [leafRoom, invited]);
            await run();
            const rootList = filterFor(root);
            const emitSpy = jest.spyOn(rootList, "emit");

            const room = mkRoom(invited);
            markInvited(invited);
            client.emit(ClientEvent.Room, room);
            jest.runOnlyPendingTimers();

            expect(emitSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(visible(rootList, invited)).toBe(true);
        });

        it("drops an accepted invite from the lists of the spaces above it, though the rooms in them did not change", async () => {
            await buildTree([invited]);
            markInvited(invited);
            await run();
            const rootList = filterFor(root);
            const subList = filterFor(sub);
            const rootSpy = jest.spyOn(rootList, "emit");
            const subSpy = jest.spyOn(subList, "emit");

            accept(invited);

            expect(rootSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(subSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(visible(rootList, invited)).toBe(false);
            expect(visible(subList, invited)).toBe(false);
            expect(visible(filterFor(leaf), invited)).toBe(true);
        });

        it("does not list an invite to a room outside the space", async () => {
            const orphanInvite = "!orphan-invite:server";
            const otherInvite = "!other-invite:server";
            const otherSpace = "!other-space:server";
            await buildTree();
            mkRoom(orphanInvite);
            mkRoom(otherInvite);
            mkSpace(otherSpace, [otherInvite]);
            markInvited(orphanInvite);
            markInvited(otherInvite);
            await run();

            const rootList = filterFor(root);
            expect(visible(rootList, orphanInvite)).toBe(false);
            expect(visible(rootList, otherInvite)).toBe(false);
            expect(visible(filterFor(otherSpace), otherInvite)).toBe(true);
        });

        it("drops an accepted invite linked only by its own m.space.parent from the lists of the spaces above it", async () => {
            const linkedInvite = "!linked-invite:server";
            await buildTree();
            mkRoom(linkedInvite);
            setParent(linkedInvite, leaf, false);
            markInvited(linkedInvite);
            await run();
            const rootList = filterFor(root);
            expect(visible(rootList, linkedInvite)).toBe(true);
            const emitSpy = jest.spyOn(rootList, "emit");

            accept(linkedInvite);

            expect(emitSpy).toHaveBeenCalledWith(FILTER_CHANGED);
            expect(visible(rootList, linkedInvite)).toBe(false);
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

        it("keeps the selected space for an invite further down, which it lists, and switches once it is accepted", async () => {
            await buildTree([invited]);
            markInvited(invited);
            await run();
            store.setActiveSpace(root, false);

            viewRoom(invited);
            expect(store.activeSpace).toBe(root);

            const viewedSpy = jest.spyOn(SdkContextClass.instance.roomViewStore, "getRoomId").mockReturnValue(invited);
            try {
                accept(invited);
            } finally {
                viewedSpy.mockRestore();
            }
            expect(store.activeSpace).toBe(leaf);
        });

        it("switches away for an invite in another space's tree, which the selected space does not list", async () => {
            const otherInvite = "!other-invite:server";
            const otherSpace = "!other-space:server";
            await buildTree();
            mkRoom(otherInvite);
            mkSpace(otherSpace, [otherInvite]);
            markInvited(otherInvite);
            await run();
            store.setActiveSpace(root, false);

            viewRoom(otherInvite);

            expect(store.activeSpace).toBe(otherSpace);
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

        it("switches to the space of a room linked to it only by the room's own m.space.parent", async () => {
            const linked = "!linked:server";
            await buildTree();
            mkRoom(linked);
            setParent(linked, leaf, false);
            await run();
            store.setActiveSpace(root, false);

            viewRoom(linked);

            expect(store.activeSpace).toBe(leaf);
            expect(visible(filterFor(leaf), linked)).toBe(true);
        });

        it("never switches to a space the user has left, though the room still names it as its parent", async () => {
            // the left space's id sorts before Leaf's, so only the check that a space lists the room rules it out
            const leftSpace = "!a-left-space:server";
            await buildTree();
            mkSpace(leftSpace);
            mocked(client.getRoom(leftSpace)!.getMyMembership).mockReturnValue(KnownMembership.Leave);
            setParent(leafRoom, leftSpace, false);
            await run();
            store.setActiveSpace(MetaSpace.Home, false);

            viewRoom(leafRoom);

            expect(store.activeSpace).toBe(leaf);
        });

        it.each([
            ["has left", KnownMembership.Leave],
            ["is only invited to", KnownMembership.Invite],
        ])("never switches to a canonical parent the user %s", async (_case, membership) => {
            // the space still lists the room as a child, and the room names it as its canonical parent
            const otherSpace = "!a-other-space:server";
            await buildTree();
            mkSpace(otherSpace, [leafRoom]);
            mocked(client.getRoom(otherSpace)!.getMyMembership).mockReturnValue(membership);
            setParent(leafRoom, otherSpace, true);
            await run();
            store.setActiveSpace(root, false);

            viewRoom(leafRoom);

            expect(store.activeSpace).toBe(leaf);
        });

        describe("just created", () => {
            let viewedSpy: jest.SpyInstance;
            beforeEach(() => {
                // no room is open until the new one is (the room view store is shared between tests)
                viewedSpy = jest.spyOn(SdkContextClass.instance.roomViewStore, "getRoomId").mockReturnValue(null);
            });
            afterEach(() => {
                viewedSpy.mockRestore();
            });

            // the room arrives from sync, then is opened as a new room
            const create = (roomId: string, parent?: string): void => {
                const room = mkRoom(roomId);
                if (parent) setParent(roomId, parent, true);
                client.emit(ClientEvent.Room, room);
                jest.runOnlyPendingTimers();
                viewedSpy.mockReturnValue(roomId);
                defaultDispatcher.dispatch({ action: Action.ViewRoom, room_id: roomId, justCreatedOpts: {} }, true);
            };

            it("opens a room created in a space below the selected one in that space", async () => {
                // createRoom puts a canonical m.space.parent in the room's initial state, then adds it to the space
                const created = "!created:server";
                await buildTree();
                await run();
                store.setActiveSpace(root, false);

                create(created, leaf);
                // when it is opened, before the space's m.space.child for it comes down sync
                expect(store.activeSpace).toBe(leaf);

                deliver(leaf, mockChildren(leaf, [leafRoom, created]));
                jest.runOnlyPendingTimers();
                expect(store.activeSpace).toBe(leaf);
                expect(visible(filterFor(leaf), created)).toBe(true);
            });

            it("keeps the selected space for a new room that is in no space", async () => {
                await buildTree();
                await run();
                store.setActiveSpace(root, false);

                create("!created-alone:server");

                expect(store.activeSpace).toBe(root);
            });
        });

        it("follows the open room when it is moved into a space below the selected one", async () => {
            await buildTree();
            await run();
            store.setActiveSpace(root, false);
            viewRoom(rootRoom);
            const viewedSpy = jest.spyOn(SdkContextClass.instance.roomViewStore, "getRoomId").mockReturnValue(rootRoom);

            mockChildren(root, [sub], [rootRoom]);
            deliver(sub, mockChildren(sub, [subRoom, leaf, rootRoom]));
            jest.runOnlyPendingTimers();
            viewedSpy.mockRestore();

            expect(store.activeSpace).toBe(sub);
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

        it("keeps the space for an invite further down, which its list shows", async () => {
            await buildTree([invited]);
            markInvited(invited);
            await run();
            firstUnread(invited);

            store.setActiveRoomInSpace(root);
            jest.runOnlyPendingTimers();

            expect(store.activeSpace).toBe(root);
            expect(viewedRoomIds).toEqual([invited]);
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

        it("keeps the space for an unread DM the Verji module registered for it, even one missing from m.direct", async () => {
            const backendDm = "!backend-dm:server";
            const room = mkRoom(backendDm);
            await buildTree();
            await run();
            // the module registers its DMs for a space's badge only with this setting on, as in Verji's configs
            const realGetValue = SettingsStore.getValue;
            const settingSpy = jest
                .spyOn(SettingsStore, "getValue")
                .mockImplementation((name: string, ...rest: any[]) =>
                    name === UIFeature.VerjiSpaceDmBadges ? true : realGetValue.call(SettingsStore, name, ...rest),
                );
            try {
                store.setVerjiDmRoomsForSpace(root, [room]);
                firstUnread(backendDm);

                store.setActiveRoomInSpace(root);
                jest.runOnlyPendingTimers();
            } finally {
                settingSpy.mockRestore();
            }

            expect(store.activeSpace).toBe(root);
        });
    });
});
