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

// VERJI: "Sort by: Date added / A-Z" for a space's child spaces, at the top of the space's menu, saved in the user's
// room account data for that space (verji/verji-src#2838). Through the real settings, down to the client's call.

import React from "react";
import { mocked } from "jest-mock";
import { act, render, RenderResult, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MatrixClient, MatrixEvent, Room, RoomEvent } from "matrix-js-sdk/src/matrix";
import { defer, IDeferred } from "matrix-js-sdk/src/utils";
import { logger } from "matrix-js-sdk/src/logger";

import SpaceContextMenu from "../../../../../src/components/views/context_menus/SpaceContextMenu";
import MatrixClientContext from "../../../../../src/contexts/MatrixClientContext";
import { _t } from "../../../../../src/languageHandler";
import SpaceStore from "../../../../../src/stores/spaces/SpaceStore";
import { SortChildSpacesBy } from "../../../../../src/settings/enums/SortChildSpacesBy";
import { mkStubRoom, stubClient } from "../../../../test-utils";

jest.mock("../../../../../src/customisations/helpers/UIComponents", () => ({
    shouldShowComponent: jest.fn(),
}));
jest.mock("../../../../../src/utils/space", () => ({
    shouldShowSpaceSettings: jest.fn(),
    showCreateNewRoom: jest.fn(),
    showCreateNewSubspace: jest.fn(),
    showSpaceInvite: jest.fn(),
    showSpacePreferences: jest.fn(),
    showSpaceSettings: jest.fn(),
}));
jest.mock("../../../../../src/utils/leave-behaviour", () => ({
    leaveSpace: jest.fn(),
}));

// where Element keeps a room's settings in the user's room account data
const ROOM_SETTINGS_EVENT_TYPE = "im.vector.web.settings";

describe("The space menu's Sort by for its child spaces (VERJI)", () => {
    let client: MatrixClient;
    let space: Room;
    let lonelySpace: Room;
    let roomSettings: MatrixEvent | undefined;
    // the save of the user's room account data, which the test finishes as the homeserver would
    let save: IDeferred<{}> | undefined;

    const renderMenu = (props: Partial<React.ComponentProps<typeof SpaceContextMenu>> = {}): RenderResult =>
        render(
            <MatrixClientContext.Provider value={client}>
                <SpaceContextMenu space={space} onFinished={jest.fn()} {...props} />
            </MatrixClientContext.Provider>,
        );
    const sortGroup = (): HTMLElement | null => screen.queryByTestId("sort-child-spaces");
    const dateAdded = (): HTMLElement =>
        screen.getByRole("menuitemradio", { name: _t("verji|sort_child_spaces|date_added") });
    const aToZ = (): HTMLElement => screen.getByRole("menuitemradio", { name: _t("room_list|sort_by_alphabet") });
    const spaceHome = (): HTMLElement => screen.getByRole("menuitem", { name: _t("space|context_menu|home") });

    const roomSettingsEvent = (sortBy: SortChildSpacesBy): MatrixEvent =>
        new MatrixEvent({
            type: ROOM_SETTINGS_EVENT_TYPE,
            room_id: space.roomId,
            content: { "Spaces.sortChildSpacesBy": sortBy },
        });
    // the homeserver takes the save, and its echo comes down the sync
    const saveSucceeds = async (sortBy: SortChildSpacesBy): Promise<void> => {
        await act(async () => {
            save!.resolve({});
            await save!.promise;
        });
        const previous = roomSettings;
        roomSettings = roomSettingsEvent(sortBy);
        act(() => {
            client.emit(RoomEvent.AccountData, roomSettings!, space, previous);
        });
    };
    const saveFails = async (): Promise<void> => {
        await act(async () => {
            save!.reject(new Error("offline"));
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    };

    beforeEach(() => {
        client = stubClient();
        roomSettings = undefined;
        save = undefined;
        space = mkStubRoom("!guest-orgs:server", "Guest Organizations", client);
        space.getAccountData = (type: string) => (type === ROOM_SETTINGS_EVENT_TYPE ? roomSettings : undefined);
        lonelySpace = mkStubRoom("!lonely:server", "Lonely", client);
        const child = mkStubRoom("!guest-org:server", "Guest org", client);
        mocked(client.getRoom).mockImplementation((id) => [space, lonelySpace].find((s) => s.roomId === id) ?? null);
        jest.spyOn(SpaceStore.instance, "getChildSpaces").mockImplementation((id) =>
            id === space.roomId ? [child] : [],
        );
        mocked(client.setRoomAccountData).mockImplementation(() => {
            save = defer<{}>();
            return save.promise;
        });
    });

    afterEach(async () => {
        // the settings keep a value being saved until the save ends, so end any a test left open
        await act(async () => {
            save?.reject(new Error("the test is over"));
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        jest.restoreAllMocks();
    });

    it("offers Sort by at the top of the menu of a space with child spaces, with Date added chosen", () => {
        renderMenu();

        expect(sortGroup()).toHaveTextContent(_t("room_list|sort_by"));
        expect(dateAdded()).toBeChecked();
        expect(aToZ()).not.toBeChecked();
        expect(sortGroup()!.compareDocumentPosition(spaceHome()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("does not offer Sort by for a space without child spaces", () => {
        renderMenu({ space: lonelySpace });

        expect(sortGroup()).not.toBeInTheDocument();
        expect(spaceHome()).toBeInTheDocument();
    });

    it("shows A-Z chosen when the space's room account data says A-Z", () => {
        roomSettings = roomSettingsEvent(SortChildSpacesBy.Name);

        renderMenu();

        expect(aToZ()).toBeChecked();
        expect(dateAdded()).not.toBeChecked();
    });

    it("saves A-Z in the user's room account data for the space, shows it at once, and keeps the menu open", async () => {
        const onFinished = jest.fn();
        renderMenu({ onFinished });

        await userEvent.click(aToZ());

        expect(client.setRoomAccountData).toHaveBeenCalledWith(space.roomId, ROOM_SETTINGS_EVENT_TYPE, {
            "Spaces.sortChildSpacesBy": SortChildSpacesBy.Name,
        });
        expect(aToZ()).toBeChecked();
        expect(onFinished).not.toHaveBeenCalled();

        await saveSucceeds(SortChildSpacesBy.Name);
        expect(aToZ()).toBeChecked();
    });

    it("saves Date added when the user goes back to it", async () => {
        roomSettings = roomSettingsEvent(SortChildSpacesBy.Name);
        renderMenu();

        await userEvent.click(dateAdded());

        expect(client.setRoomAccountData).toHaveBeenCalledWith(space.roomId, ROOM_SETTINGS_EVENT_TYPE, {
            "Spaces.sortChildSpacesBy": SortChildSpacesBy.DateAdded,
        });
        expect(dateAdded()).toBeChecked();
    });

    it("shows the stored choice again when the homeserver refuses the save", async () => {
        renderMenu();
        await userEvent.click(aToZ());
        expect(aToZ()).toBeChecked();

        await saveFails();

        expect(dateAdded()).toBeChecked();
        expect(aToZ()).not.toBeChecked();
    });

    it("saves the choice and closes the menu on Enter", async () => {
        const onFinished = jest.fn();
        renderMenu({ onFinished });

        aToZ().focus();
        await userEvent.keyboard("{Enter}");

        expect(client.setRoomAccountData).toHaveBeenCalledWith(space.roomId, ROOM_SETTINGS_EVENT_TYPE, {
            "Spaces.sortChildSpacesBy": SortChildSpacesBy.Name,
        });
        expect(onFinished).toHaveBeenCalled();
    });

    it("logs, and changes nothing, when the choice cannot be saved at all", async () => {
        // a guest has no room account data
        mocked(client.isGuest).mockReturnValue(true);
        const loggedError = jest.spyOn(logger, "error").mockImplementation(() => {});
        renderMenu();

        await userEvent.click(aToZ());

        expect(client.setRoomAccountData).not.toHaveBeenCalled();
        expect(loggedError).toHaveBeenCalled();
        expect(dateAdded()).toBeChecked();
    });
});
