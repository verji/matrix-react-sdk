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

// VERJI: the space panel lists a space's child spaces A-Z, Æ Ø Å after Z, when the user chose that for the space in its
// menu, and otherwise in the order they were added (verji/verji-src#2838).

import { EventEmitter } from "events";
import React from "react";
import { act, render } from "@testing-library/react";
import { mocked } from "jest-mock";
import { MatrixClient, MatrixEvent, Room, RoomEvent } from "matrix-js-sdk/src/matrix";
import { defer } from "matrix-js-sdk/src/utils";

import { SpaceItem } from "../../../../../src/components/views/spaces/SpaceTreeLevel";
import MatrixClientContext from "../../../../../src/contexts/MatrixClientContext";
import { MetaSpace } from "../../../../../src/stores/spaces";
import SpaceStore from "../../../../../src/stores/spaces/SpaceStore";
import SpaceTreeLevelLayoutStore from "../../../../../src/stores/spaces/SpaceTreeLevelLayoutStore";
import { SortChildSpacesBy } from "../../../../../src/settings/enums/SortChildSpacesBy";
import SettingsStore from "../../../../../src/settings/SettingsStore";
import { SettingLevel } from "../../../../../src/settings/SettingLevel";
import { mkStubRoom, stubClient } from "../../../../test-utils";
import DMRoomMap from "../../../../../src/utils/DMRoomMap";
import { setEnglishAsDefaultLocale } from "../../../../test-utils/verji/englishDefaultLocale";

jest.mock("../../../../../src/stores/spaces/SpaceStore", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const EventEmitter = require("events");
    class MockSpaceStore extends EventEmitter {
        getChildSpaces = jest.fn();
        getKnownParents = jest.fn();
        getNotificationState = (): null => null;
        setActiveSpace = jest.fn();
    }
    return { instance: new MockSpaceStore() };
});

// where Element keeps a room's settings in the user's room account data
const ROOM_SETTINGS_EVENT_TYPE = "im.vector.web.settings";

describe("The space panel sorts a space's child spaces as the user chose (VERJI)", () => {
    const guestOrgs = "!guest-orgs:server";
    const zebra = "!zebra:server";
    const asane = "!asane:server";
    const bergen = "!bergen:server";
    const orsta = "!orsta:server";
    const names: Record<string, string> = {
        [guestOrgs]: "Guest Organizations",
        [zebra]: "Zebra",
        [asane]: "Åsane",
        [bergen]: "Bergen",
        [orsta]: "Ørsta",
    };
    // as SpaceStore orders them: the order they were added
    const addedOrder = [zebra, asane, bergen, orsta];

    let client: MatrixClient;
    let spaces: Record<string, Room & EventEmitter>;
    let roomSettings: MatrixEvent | undefined;

    const panel = (): JSX.Element => (
        <MatrixClientContext.Provider value={client}>
            <ul>
                <SpaceItem space={spaces[guestOrgs]} activeSpaces={[MetaSpace.Home]} />
            </ul>
        </MatrixClientContext.Provider>
    );
    // the names the panel shows, top to bottom, the parent first
    const shownNames = (): string[] =>
        Array.from(document.querySelectorAll(".mx_SpaceButton_name")).map((name) => name.textContent ?? "");

    const roomSettingsEvent = (sortBy: SortChildSpacesBy): MatrixEvent =>
        new MatrixEvent({
            type: ROOM_SETTINGS_EVENT_TYPE,
            room_id: guestOrgs,
            content: { "Spaces.sortChildSpacesBy": sortBy },
        });
    // the user's choice for Guest Organizations, as stored before the panel opens
    const storeSortChildSpacesBy = (sortBy: SortChildSpacesBy): void => {
        roomSettings = roomSettingsEvent(sortBy);
    };
    // the user's choice for Guest Organizations, as the homeserver echoes it back while the panel is open
    const echoSortChildSpacesBy = (sortBy: SortChildSpacesBy): void => {
        const previous = roomSettings;
        roomSettings = roomSettingsEvent(sortBy);
        act(() => {
            client.emit(RoomEvent.AccountData, roomSettings!, spaces[guestOrgs], previous);
        });
    };
    // a child space is renamed: the room says so, and the client passes it on, as matrix-js-sdk does
    const rename = (spaceId: string, name: string): void => {
        spaces[spaceId].name = name;
        act(() => {
            spaces[spaceId].emit(RoomEvent.Name, spaces[spaceId]);
            client.emit(RoomEvent.Name, spaces[spaceId]);
        });
    };

    // so that a sort which leaves the locale out shows here, also on a Norwegian machine
    let restoreLocale: () => void;
    beforeAll(() => {
        restoreLocale = setEnglishAsDefaultLocale();
    });
    afterAll(() => {
        restoreLocale();
    });

    beforeEach(() => {
        client = stubClient();
        DMRoomMap.makeShared(client);
        roomSettings = undefined;
        spaces = Object.fromEntries(
            Object.keys(names).map((id) => {
                const space = mkStubRoom(id, names[id], client) as Room & EventEmitter;
                const emitter = new EventEmitter();
                space.on = emitter.on.bind(emitter) as Room["on"];
                space.off = emitter.off.bind(emitter) as Room["off"];
                space.emit = emitter.emit.bind(emitter) as Room["emit"];
                return [id, space];
            }),
        );
        spaces[guestOrgs].getAccountData = (type: string) =>
            type === ROOM_SETTINGS_EVENT_TYPE ? roomSettings : undefined;
        mocked(client.getRoom).mockImplementation((id) => (id ? spaces[id] : null) ?? null);
        mocked(SpaceStore.instance.getChildSpaces).mockImplementation((id: string) =>
            id === guestOrgs ? addedOrder.map((childId) => spaces[childId]) : [],
        );
        mocked(SpaceStore.instance.getKnownParents).mockReturnValue(new Set());
        // Guest Organizations is open, so its child spaces show
        SpaceTreeLevelLayoutStore.instance.setSpaceCollapsedState(guestOrgs, undefined, false);
    });

    afterEach(() => {
        localStorage.clear();
    });

    it("lists the child spaces in the order they were added, by default", () => {
        render(panel());

        expect(shownNames()).toEqual(["Guest Organizations", "Zebra", "Åsane", "Bergen", "Ørsta"]);
    });

    it("lists them A-Z, Æ Ø Å after Z, when the space's room account data says A-Z", () => {
        storeSortChildSpacesBy(SortChildSpacesBy.Name);

        render(panel());

        expect(shownNames()).toEqual(["Guest Organizations", "Bergen", "Zebra", "Ørsta", "Åsane"]);
    });

    it("sorts them again when the user changes the choice", () => {
        render(panel());

        echoSortChildSpacesBy(SortChildSpacesBy.Name);
        expect(shownNames()).toEqual(["Guest Organizations", "Bergen", "Zebra", "Ørsta", "Åsane"]);

        echoSortChildSpacesBy(SortChildSpacesBy.DateAdded);
        expect(shownNames()).toEqual(["Guest Organizations", "Zebra", "Åsane", "Bergen", "Ørsta"]);
    });

    it("sorts them again when a child space is renamed", () => {
        storeSortChildSpacesBy(SortChildSpacesBy.Name);
        render(panel());

        rename(bergen, "Ålesund");

        expect(shownNames()).toEqual(["Guest Organizations", "Zebra", "Ørsta", "Ålesund", "Åsane"]);
    });

    it("does not reorder them on a rename while they are in the order they were added", () => {
        render(panel());

        rename(bergen, "Ålesund");

        expect(shownNames()).toEqual(["Guest Organizations", "Zebra", "Åsane", "Ålesund", "Ørsta"]);
    });

    it("shows A-Z at once while the choice is saved, and the order added again when saving fails", async () => {
        const save = defer<{}>();
        mocked(client.setRoomAccountData).mockReturnValue(save.promise);
        render(panel());

        let saved: Promise<void>;
        act(() => {
            saved = SettingsStore.setValue(
                "Spaces.sortChildSpacesBy",
                guestOrgs,
                SettingLevel.ROOM_ACCOUNT,
                SortChildSpacesBy.Name,
            );
        });
        expect(shownNames()).toEqual(["Guest Organizations", "Bergen", "Zebra", "Ørsta", "Åsane"]);

        await act(async () => {
            save.reject(new Error("offline"));
            await saved;
        });

        expect(shownNames()).toEqual(["Guest Organizations", "Zebra", "Åsane", "Bergen", "Ørsta"]);
    });

    it("stops watching the choice when the space leaves the panel", () => {
        const watchSetting = jest.spyOn(SettingsStore, "watchSetting");
        const unwatchSetting = jest.spyOn(SettingsStore, "unwatchSetting");
        const { unmount } = render(panel());
        const watching = watchSetting.mock.calls
            .map(([settingName], i) => [settingName, watchSetting.mock.results[i].value])
            .filter(([settingName]) => settingName === "Spaces.sortChildSpacesBy")
            .map(([, ref]) => ref);
        expect(watching.length).toBeGreaterThan(0);

        unmount();

        expect(unwatchSetting.mock.calls.map(([ref]) => ref)).toEqual(expect.arrayContaining(watching));
        // one by one: restoring all mocks would also undo the English default locale
        watchSetting.mockRestore();
        unwatchSetting.mockRestore();
    });

    it("stops listening for renames when the space leaves the panel", () => {
        const on = jest.spyOn(client, "on");
        const off = jest.spyOn(client, "off");
        const renameListeners = (calls: unknown[][]): unknown[] =>
            calls.filter(([event]) => event === RoomEvent.Name).map(([, listener]) => listener);
        const { unmount } = render(panel());
        const listening = renameListeners(on.mock.calls);
        expect(listening.length).toBeGreaterThan(0);

        unmount();

        const stopped = renameListeners(off.mock.calls);
        expect(stopped).toHaveLength(listening.length);
        expect(stopped).toEqual(expect.arrayContaining(listening));
    });
});
