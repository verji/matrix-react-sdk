/*
Copyright 2021 The Matrix.org Foundation C.I.C.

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

import React, { useContext, useState } from "react";
import { Room, EventType, RoomType } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { IProps as IContextMenuProps } from "../../structures/ContextMenu";
import IconizedContextMenu, { IconizedContextMenuOption, IconizedContextMenuOptionList } from "./IconizedContextMenu";
import { _t } from "../../../languageHandler";
import {
    shouldShowSpaceSettings,
    showCreateNewRoom,
    showCreateNewSubspace,
    showSpaceInvite,
    showSpacePreferences,
    showSpaceSettings,
} from "../../../utils/space";
import { leaveSpace } from "../../../utils/leave-behaviour";
import MatrixClientContext from "../../../contexts/MatrixClientContext";
import { ButtonEvent } from "../elements/AccessibleButton";
import defaultDispatcher from "../../../dispatcher/dispatcher";
import { BetaPill } from "../beta/BetaCard";
import SettingsStore from "../../../settings/SettingsStore";
import { useFeatureEnabled, useSettingValue } from "../../../hooks/useSettings";
import { Action } from "../../../dispatcher/actions";
import { shouldShowComponent } from "../../../customisations/helpers/UIComponents";
import { UIComponent, UIFeature } from "../../../settings/UIFeature";
import PosthogTrackers from "../../../PosthogTrackers";
import { ViewRoomPayload } from "../../../dispatcher/payloads/ViewRoomPayload";
// VERJI: Hierarchy V2 per-user gating
import { useVerjiGate } from "../../../hooks/useVerjiPermissions";
import {
    getAddExistingGuestOrgGate,
    getAddExistingRoomGate,
    getCreateRoomGate,
    isGateDisabled,
    isGateOffered,
    isGateVisible,
} from "../../../stores/verji/verjiGates";
import { showAddExistingGuestOrgDialog } from "../dialogs/verji/AddExistingGuestOrgDialog";
import { showAddExistingRoomToOrgUnitDialog } from "../dialogs/verji/AddExistingRoomToOrgUnitDialog";
import { isOrganizationApiConfigured } from "../../../stores/verji/verjiOrgUnitRooms";
import { useHasOrgUnitWithoutCategory } from "../../../hooks/useHasOrgUnitWithoutCategory";
import { StyledMenuItemRadio } from "../../../accessibility/context_menu/StyledMenuItemRadio";
import { SettingLevel } from "../../../settings/SettingLevel";
import { SortChildSpacesBy } from "../../../settings/enums/SortChildSpacesBy";
import SpaceStore from "../../../stores/spaces/SpaceStore";

interface IProps extends IContextMenuProps {
    space?: Room;
    hideHeader?: boolean;
}

const SpaceContextMenu: React.FC<IProps> = ({ space, hideHeader, onFinished, ...props }) => {
    const cli = useContext(MatrixClientContext);
    const userId = cli.getSafeUserId();
    const videoRoomsEnabled = useFeatureEnabled("feature_video_rooms");
    const elementCallVideoRoomsEnabled = useFeatureEnabled("feature_element_call_video_rooms");
    // VERJI: the same create-room rule as the Rooms sublist "+", resolved for the space this menu
    // belongs to. Called before the early return below — it is a hook.
    const createRoomGate = useVerjiGate(space, getCreateRoomGate);
    // VERJI: the tenant's PrimaryContact, and a guest org's Owner for their own, bring guest orgs and
    // rooms from before Hierarchy V2 in (verji/verji-src#2117). Hooks too, so before the early return.
    // The options call the Organization API, so they are offered only where it is configured. A
    // StandardUser is offered "Add existing Guest Organization" once the API says one they own has
    // no category yet.
    const organizationApi = isOrganizationApiConfigured();
    const addExistingGuestOrgGate = useVerjiGate(space, getAddExistingGuestOrgGate);
    const addExistingRoomGate = useVerjiGate(space, getAddExistingRoomGate);
    const hasOrgUnitWithoutCategory = useHasOrgUnitWithoutCategory(
        space,
        organizationApi && isGateOffered(addExistingGuestOrgGate),
    );
    // VERJI: how the space panel lists this space's child spaces (verji/verji-src#2838). The choice is room account
    // data, which reads as changed only once the homeserver echoes it back, so the menu shows the user's choice at
    // once and falls back to the stored one if saving it fails. Hooks too, so before the early return.
    const storedSortChildSpacesBy = useSettingValue<SortChildSpacesBy>(
        "Spaces.sortChildSpacesBy",
        space?.roomId ?? null,
    );
    const [chosenSortChildSpacesBy, setChosenSortChildSpacesBy] = useState<SortChildSpacesBy>();

    if (!space) return null;

    let inviteOption: JSX.Element | null = null;
    if (space.getJoinRule() === "public" || space.canInvite(userId)) {
        const onInviteClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            showSpaceInvite(space);
            onFinished();
        };

        inviteOption = (
            <IconizedContextMenuOption
                data-testid="invite-option"
                className="mx_SpacePanel_contextMenu_inviteButton"
                iconClassName="mx_SpacePanel_iconInvite"
                label={_t("action|invite")}
                onClick={onInviteClick}
            />
        );
    }

    let settingsOption: JSX.Element | null = null;
    let leaveOption: JSX.Element | null = null;
    if (shouldShowSpaceSettings(space)) {
        const onSettingsClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            showSpaceSettings(space);
            onFinished();
        };

        settingsOption = (
            <IconizedContextMenuOption
                data-testid="settings-option"
                iconClassName="mx_SpacePanel_iconSettings"
                label={_t("common|settings")}
                onClick={onSettingsClick}
            />
        );
    } else {
        const onLeaveClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            leaveSpace(space);
            onFinished();
        };

        leaveOption = (
            <IconizedContextMenuOption
                data-testid="leave-option"
                iconClassName="mx_SpacePanel_iconLeave"
                className="mx_IconizedContextMenu_option_red"
                label={_t("space|leave_dialog_action")}
                onClick={onLeaveClick}
            />
        );
    }

    let devtoolsOption: JSX.Element | null = null;
    if (SettingsStore.getValue("developerMode")) {
        const onViewTimelineClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            defaultDispatcher.dispatch<ViewRoomPayload>({
                action: Action.ViewRoom,
                room_id: space.roomId,
                forceTimeline: true,
                metricsTrigger: undefined, // room doesn't change
            });
            onFinished();
        };

        devtoolsOption = (
            <IconizedContextMenuOption
                iconClassName="mx_SpacePanel_iconSettings"
                label={_t("space|context_menu|devtools_open_timeline")}
                onClick={onViewTimelineClick}
            />
        );
    }

    const hasPermissionToAddSpaceChild = space.currentState.maySendStateEvent(EventType.SpaceChild, userId);
    // VERJI: a Hidden create-room verdict removes the room options, as it removes the Rooms "+";
    // a denial keeps them, disabled, with the hint as their tooltip, and so does a Checking verdict
    // while the access context is re-fetched (verji/verji-src#1507).
    const canAddRooms =
        hasPermissionToAddSpaceChild && shouldShowComponent(UIComponent.CreateRooms) && isGateVisible(createRoomGate);
    const createRoomDenied = isGateDisabled(createRoomGate);
    const createRoomHint = createRoomDenied ? createRoomGate.hint : undefined;
    const canAddVideoRooms = canAddRooms && videoRoomsEnabled;
    const canAddSubSpaces = hasPermissionToAddSpaceChild && shouldShowComponent(UIComponent.CreateSpaces);
    // VERJI START: the two "Add existing" options of verji/verji-src#2117 exist only in the beta,
    // so they render on Allowed alone, never on NotGated, and only where the Organization API,
    // which they call, is configured. They do not ask for the right to send m.space.child: the
    // Organization API does the assigning, not the client.
    const showAddSubSpace = canAddSubSpaces && !!SettingsStore.getValue(UIFeature.AddSubSpace);
    const canAddExistingGuestOrg =
        organizationApi && isGateOffered(addExistingGuestOrgGate) && hasOrgUnitWithoutCategory;
    const canAddExistingRoom = organizationApi && isGateOffered(addExistingRoomGate);
    // VERJI END

    let newRoomSection: JSX.Element | null = null;
    // VERJI: asks for an option that will render, so the "Add" header never stands alone — the
    // sub-space option also depends on UIFeature.AddSubSpace.
    if (canAddRooms || showAddSubSpace || canAddExistingGuestOrg || canAddExistingRoom) {
        const onNewRoomClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            PosthogTrackers.trackInteraction("WebSpaceContextMenuNewRoomItem", ev);
            showCreateNewRoom(space);
            onFinished();
        };

        const onNewVideoRoomClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            showCreateNewRoom(space, elementCallVideoRoomsEnabled ? RoomType.UnstableCall : RoomType.ElementVideo);
            onFinished();
        };

        const onNewSubspaceClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            showCreateNewSubspace(space);
            onFinished();
        };

        // VERJI START: verji/verji-src#2117
        const onAddExistingGuestOrgClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            showAddExistingGuestOrgDialog(space);
            onFinished();
        };

        const onAddExistingRoomClick = (ev: ButtonEvent): void => {
            ev.preventDefault();
            ev.stopPropagation();

            showAddExistingRoomToOrgUnitDialog(space);
            onFinished();
        };
        // VERJI END

        newRoomSection = (
            <>
                <div data-testid="add-to-space-header" className="mx_SpacePanel_contextMenu_separatorLabel">
                    {_t("action|add")}
                </div>
                {canAddRooms && (
                    <IconizedContextMenuOption
                        data-testid="new-room-option"
                        iconClassName="mx_SpacePanel_iconPlus"
                        label={_t("common|room")}
                        onClick={onNewRoomClick}
                        disabled={createRoomDenied}
                        title={createRoomHint}
                    />
                )}
                {canAddVideoRooms && (
                    <IconizedContextMenuOption
                        data-testid="new-video-room-option"
                        iconClassName="mx_SpacePanel_iconPlus"
                        label={_t("common|video_room")}
                        onClick={onNewVideoRoomClick}
                        disabled={createRoomDenied}
                        title={createRoomHint}
                    >
                        <BetaPill />
                    </IconizedContextMenuOption>
                )}
                {showAddSubSpace && (
                    <IconizedContextMenuOption
                        data-testid="new-subspace-option"
                        iconClassName="mx_SpacePanel_iconPlus"
                        label={_t("common|space")}
                        onClick={onNewSubspaceClick}
                    >
                        <BetaPill />
                    </IconizedContextMenuOption>
                )}
                {/* VERJI: verji/verji-src#2117 — the tenant's PrimaryContact, and a guest org's Owner */}
                {canAddExistingGuestOrg && (
                    <IconizedContextMenuOption
                        data-testid="add-existing-guest-org-option"
                        iconClassName="mx_SpacePanel_iconPlus"
                        label={_t("verji|add_existing|guest_org_option")}
                        onClick={onAddExistingGuestOrgClick}
                    />
                )}
                {canAddExistingRoom && (
                    <IconizedContextMenuOption
                        data-testid="add-existing-room-option"
                        iconClassName="mx_SpacePanel_iconPlus"
                        label={_t("verji|add_existing|room_option")}
                        onClick={onAddExistingRoomClick}
                    />
                )}
            </>
        );
    }

    const onPreferencesClick = (ev: ButtonEvent): void => {
        ev.preventDefault();
        ev.stopPropagation();

        showSpacePreferences(space);
        onFinished();
    };

    const openSpace = (ev: ButtonEvent): void => {
        ev.preventDefault();
        ev.stopPropagation();

        defaultDispatcher.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            room_id: space.roomId,
            metricsTrigger: undefined, // other
        });
        onFinished();
    };

    const onExploreRoomsClick = (ev: ButtonEvent): void => {
        PosthogTrackers.trackInteraction("WebSpaceContextMenuExploreRoomsItem", ev);
        openSpace(ev);
    };

    const onHomeClick = (ev: ButtonEvent): void => {
        PosthogTrackers.trackInteraction("WebSpaceContextMenuHomeItem", ev);
        openSpace(ev);
    };

    // VERJI START: "Sort by: Date added / A-Z", for a space that has child spaces, at the top as in the room list's
    // menu (verji/verji-src#2838). Choosing one keeps the menu open, as there; Enter closes it.
    let sortSection: JSX.Element | null = null;
    if (SpaceStore.instance.getChildSpaces(space.roomId).length > 0) {
        const sortsByName = (chosenSortChildSpacesBy ?? storedSortChildSpacesBy) === SortChildSpacesBy.Name;
        const onSortChange = (sortBy: SortChildSpacesBy): void => {
            setChosenSortChildSpacesBy(sortBy);
            SettingsStore.setValue("Spaces.sortChildSpacesBy", space.roomId, SettingLevel.ROOM_ACCOUNT, sortBy).catch(
                (e) => {
                    logger.error("[Verji.SpacePanel] Failed to save how a space's child spaces are sorted", e);
                    setChosenSortChildSpacesBy(undefined);
                },
            );
        };

        sortSection = (
            <IconizedContextMenuOptionList first className="mx_SpacePanel_contextMenu_sort">
                <fieldset data-testid="sort-child-spaces">
                    <legend className="mx_SpacePanel_contextMenu_separatorLabel">{_t("room_list|sort_by")}</legend>
                    <StyledMenuItemRadio
                        onClose={onFinished}
                        onChange={() => onSortChange(SortChildSpacesBy.DateAdded)}
                        checked={!sortsByName}
                        name="mx_SpaceContextMenu_sortChildSpacesBy"
                    >
                        {_t("verji|sort_child_spaces|date_added")}
                    </StyledMenuItemRadio>
                    <StyledMenuItemRadio
                        onClose={onFinished}
                        onChange={() => onSortChange(SortChildSpacesBy.Name)}
                        checked={sortsByName}
                        name="mx_SpaceContextMenu_sortChildSpacesBy"
                    >
                        {_t("room_list|sort_by_alphabet")}
                    </StyledMenuItemRadio>
                </fieldset>
            </IconizedContextMenuOptionList>
        );
    }
    // VERJI END

    return (
        <IconizedContextMenu {...props} onFinished={onFinished} className="mx_SpacePanel_contextMenu" compact>
            {!hideHeader && <div className="mx_SpacePanel_contextMenu_header">{space.name}</div>}
            {sortSection}
            <IconizedContextMenuOptionList first={!sortSection}>
                <IconizedContextMenuOption
                    iconClassName="mx_SpacePanel_iconHome"
                    label={_t("space|context_menu|home")}
                    onClick={onHomeClick}
                />
                {inviteOption}
                {SettingsStore.getValue(UIFeature.ShowSpaceLandingPageDetails) && (
                    <IconizedContextMenuOption
                        iconClassName="mx_SpacePanel_iconExplore"
                        label={
                            canAddRooms ? _t("space|context_menu|manage_and_explore") : _t("space|context_menu|explore")
                        }
                        onClick={onExploreRoomsClick}
                    />
                )}
                <IconizedContextMenuOption
                    iconClassName="mx_SpacePanel_iconPreferences"
                    label={_t("common|preferences")}
                    onClick={onPreferencesClick}
                />
                {devtoolsOption}
                {settingsOption}
                {SettingsStore.getValue(UIFeature.ShowLeaveSpaceInContextMenu) && leaveOption}
                {newRoomSection}
            </IconizedContextMenuOptionList>
        </IconizedContextMenu>
    );
};

export default SpaceContextMenu;
