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

// VERJI: the space panel expands the spaces above the selected space, so the selected space is always in view, also
// when a room opened from elsewhere switches to a space nested below a collapsed one.

import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { mocked } from "jest-mock";
import { MatrixClient, Room } from "matrix-js-sdk/src/matrix";

import { SpaceItem } from "../../../../../src/components/views/spaces/SpaceTreeLevel";
import MatrixClientContext from "../../../../../src/contexts/MatrixClientContext";
import { MetaSpace, SpaceKey } from "../../../../../src/stores/spaces";
import SpaceStore from "../../../../../src/stores/spaces/SpaceStore";
import SpaceTreeLevelLayoutStore from "../../../../../src/stores/spaces/SpaceTreeLevelLayoutStore";
import { mkStubRoom, stubClient } from "../../../../test-utils";
import DMRoomMap from "../../../../../src/utils/DMRoomMap";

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

describe("The space panel shows the selected space (VERJI)", () => {
    // Root > Sub > Leaf, Root > Sibling > SiblingSub, and Other > OtherSub; tests add more below
    const root = "!root:server";
    const sub = "!sub:server";
    const leaf = "!leaf:server";
    const sibling = "!sibling:server";
    const siblingSub = "!sibling-sub:server";
    const other = "!other:server";
    const otherSub = "!other-sub:server";
    const deep = "!deep:server";
    const invitedSub = "!invited-sub:server";
    const loopB = "!loop-b:server";
    const loopC = "!loop-c:server";
    const names: Record<string, string> = {
        [root]: "Root",
        [sub]: "Sub",
        [leaf]: "Leaf",
        [sibling]: "Sibling",
        [siblingSub]: "SiblingSub",
        [other]: "Other",
        [otherSub]: "OtherSub",
        [deep]: "Deep",
        [invitedSub]: "InvitedSub",
        [loopB]: "LoopB",
        [loopC]: "LoopC",
    };
    let childrenOf: Record<string, string[]> = {};

    let client: MatrixClient;
    let spaces: Record<string, Room>;

    // the parents of a space, and with includeAncestors all the spaces above it, as SpaceStore gives them
    const knownParents = (spaceId: string, includeAncestors?: boolean): Set<string> => {
        const parentsOf = (id: string): string[] =>
            Object.keys(childrenOf).filter((parent) => childrenOf[parent].includes(id));
        if (!includeAncestors) return new Set(parentsOf(spaceId));
        const above = new Set<string>();
        const walk = (id: string): void =>
            parentsOf(id).forEach((parent) => {
                if (!above.has(parent)) {
                    above.add(parent);
                    walk(parent);
                }
            });
        walk(spaceId);
        return above;
    };

    // the root spaces, as the space panel lists them, wide or narrow
    const panel = (activeSpaces: SpaceKey[], isPanelCollapsed = false): JSX.Element => (
        <MatrixClientContext.Provider value={client}>
            <ul>
                {[root, other].map((id) => (
                    <SpaceItem
                        key={id}
                        space={spaces[id]}
                        activeSpaces={activeSpaces}
                        isPanelCollapsed={isPanelCollapsed}
                    />
                ))}
            </ul>
        </MatrixClientContext.Provider>
    );
    const item = (spaceId: string): HTMLElement | null =>
        screen.queryByRole("button", { name: names[spaceId] })?.closest("li") ?? null;
    const expanded = (spaceId: string): boolean => item(spaceId)?.getAttribute("aria-expanded") === "true";
    const collapse = (spaceId: string, parents?: Set<string>): void =>
        SpaceTreeLevelLayoutStore.instance.setSpaceCollapsedState(spaceId, parents, true);
    const storeExpanded = (spaceId: string, parents?: Set<string>): void =>
        SpaceTreeLevelLayoutStore.instance.setSpaceCollapsedState(spaceId, parents, false);
    // a click on the space's own collapse / expand toggle
    const toggle = (spaceId: string): void => {
        fireEvent.click(item(spaceId)!.querySelector(":scope > .mx_SpaceButton > .mx_SpaceButton_toggleCollapse")!);
    };

    beforeEach(() => {
        client = stubClient();
        DMRoomMap.makeShared(client);
        childrenOf = { [root]: [sub, sibling], [sub]: [leaf], [sibling]: [siblingSub], [other]: [otherSub] };
        spaces = Object.fromEntries(Object.keys(names).map((id) => [id, mkStubRoom(id, names[id], client)]));
        mocked(SpaceStore.instance.getChildSpaces).mockImplementation((id: string) =>
            (childrenOf[id] ?? []).map((childId) => spaces[childId]),
        );
        mocked(SpaceStore.instance.getKnownParents).mockImplementation(knownParents);
        // root spaces start collapsed; Sub and Sibling are collapsed too
        collapse(sub, new Set([root]));
        collapse(sibling, new Set([root]));
    });

    afterEach(() => {
        localStorage.clear();
    });

    it("expands the spaces above the selected space when the selection moves below a collapsed one", () => {
        const { rerender } = render(panel([MetaSpace.Home]));
        expect(item(leaf)).toBeNull();

        rerender(panel([leaf]));

        expect(expanded(root)).toBe(true);
        expect(expanded(sub)).toBe(true);
        expect(item(leaf)?.getAttribute("aria-selected")).toBe("true");
        // spaces that do not hold the selected one stay collapsed
        expect(expanded(sibling)).toBe(false);
        expect(expanded(other)).toBe(false);
    });

    it("keeps the expansion, as a click on the toggle would", () => {
        const { rerender, unmount } = render(panel([MetaSpace.Home]));
        rerender(panel([leaf]));
        unmount();

        render(panel([MetaSpace.Home]));

        expect(expanded(root)).toBe(true);
        expect(expanded(sub)).toBe(true);
    });

    it("shows the selected space when the panel opens with a space below a collapsed one selected", () => {
        render(panel([leaf]));

        expect(item(leaf)?.getAttribute("aria-selected")).toBe("true");
    });

    it("leaves a space collapsed that the user collapses while the selection stays", () => {
        const { rerender } = render(panel([MetaSpace.Home]));
        rerender(panel([leaf]));

        fireEvent.click(screen.getAllByRole("button", { name: "Collapse" })[0]);
        expect(expanded(root)).toBe(false);
        // the panel renders again, e.g. on a badge update, with a new list holding the same selected space
        rerender(panel([leaf]));

        expect(expanded(root)).toBe(false);
    });

    describe("a space the user collapses while the selection stays below it stays collapsed", () => {
        it("when its parent is collapsed and expanded again", () => {
            const { rerender } = render(panel([MetaSpace.Home]));
            rerender(panel([leaf]));
            toggle(sub);
            expect(expanded(sub)).toBe(false);

            toggle(root);
            toggle(root);

            expect(expanded(root)).toBe(true);
            expect(expanded(sub)).toBe(false);
        });

        it("when the space panel is narrowed and widened again", () => {
            const { rerender } = render(panel([MetaSpace.Home]));
            rerender(panel([leaf]));
            toggle(sub);

            rerender(panel([leaf], true));
            rerender(panel([leaf], false));

            expect(expanded(root)).toBe(true);
            expect(expanded(sub)).toBe(false);
        });
    });

    it("reveals the selected space when the narrow panel is widened, after the selection moved while it was narrow", () => {
        const { rerender } = render(panel([MetaSpace.Home], true));
        rerender(panel([leaf], true));

        rerender(panel([leaf], false));

        expect(item(leaf)?.getAttribute("aria-selected")).toBe("true");
    });

    it("does not expand the selected space itself", () => {
        const { rerender } = render(panel([MetaSpace.Home]));

        rerender(panel([sub]));

        expect(expanded(root)).toBe(true);
        expect(item(sub)?.getAttribute("aria-selected")).toBe("true");
        expect(expanded(sub)).toBe(false);
    });

    it("does not count the selected space as above itself where spaces list each other", () => {
        childrenOf[leaf] = [root];
        const { rerender } = render(panel([MetaSpace.Home]));

        rerender(panel([root]));

        expect(expanded(root)).toBe(false);
    });

    it("reveals the selected space when a space on the way is on screen and collapsed", () => {
        storeExpanded(root);
        const { rerender } = render(panel([MetaSpace.Home]));
        expect(expanded(sub)).toBe(false);

        rerender(panel([leaf]));

        expect(expanded(sub)).toBe(true);
        expect(item(leaf)?.getAttribute("aria-selected")).toBe("true");
    });

    it("reveals a selected space three levels down", () => {
        childrenOf[leaf] = [deep];
        collapse(leaf, new Set([root, sub]));
        const { rerender } = render(panel([MetaSpace.Home]));

        rerender(panel([deep]));

        expect(expanded(root)).toBe(true);
        expect(expanded(sub)).toBe(true);
        expect(expanded(leaf)).toBe(true);
        expect(item(deep)?.getAttribute("aria-selected")).toBe("true");
    });

    it("shows the selected space when a root space opens already expanded, with a collapsed space on the way", () => {
        storeExpanded(root);

        render(panel([leaf]));

        expect(item(leaf)?.getAttribute("aria-selected")).toBe("true");
        // and the stored state matches what is shown: reopening the root keeps Sub expanded
        toggle(root);
        toggle(root);
        expect(expanded(sub)).toBe(true);
    });

    it("does not expand a space for a selected sub-space the panel shows elsewhere, such as an invited one", () => {
        // the store counts Root as above the invited sub-space, but the panel shows that space at the top
        mocked(SpaceStore.instance.getKnownParents).mockImplementation((id: string, includeAncestors?: boolean) =>
            id === invitedSub ? new Set([root]) : knownParents(id, includeAncestors),
        );
        const { rerender } = render(panel([MetaSpace.Home]));

        rerender(panel([invitedSub]));

        expect(expanded(root)).toBe(false);
    });

    describe("where spaces list each other", () => {
        it("leaves a space collapsed that lists its parent back and does not lead to the selected space", () => {
            // Sub lists LoopB, and LoopB lists Sub back besides LoopC
            childrenOf[sub] = [loopB, leaf];
            childrenOf[loopB] = [sub, loopC];
            collapse(loopB, new Set([root, sub]));
            const { rerender } = render(panel([MetaSpace.Home]));

            rerender(panel([leaf]));

            expect(expanded(sub)).toBe(true);
            expect(expanded(loopB)).toBe(false);
        });

        it("leaves a space below the selected one collapsed that lists the selected one back", () => {
            childrenOf[leaf] = [sub, deep];
            storeExpanded(root);
            storeExpanded(sub, new Set([root]));
            collapse(leaf, new Set([root, sub]));
            const { rerender } = render(panel([MetaSpace.Home]));
            expect(expanded(leaf)).toBe(false);

            rerender(panel([sub]));

            expect(item(sub)?.getAttribute("aria-selected")).toBe("true");
            expect(expanded(leaf)).toBe(false);
        });
    });
});
