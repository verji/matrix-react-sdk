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

import { MatrixClient, Room } from "matrix-js-sdk/src/matrix";

import { mkStubRoom, stubClient } from "../../../test-utils";
import { DefaultTagID } from "../../../../src/stores/room-list/models";
import { IAlgorithm } from "../../../../src/stores/room-list/algorithms/tag-sorting/IAlgorithm";
import { setEnglishAsDefaultLocale } from "../../../test-utils/verji/englishDefaultLocale";

describe("AlphabeticAlgorithm", () => {
    let restoreLocale: () => void;
    let algorithm: IAlgorithm;
    let client: MatrixClient;

    beforeAll(() => {
        restoreLocale = setEnglishAsDefaultLocale();
        // Loaded, with whatever it compares names with, after the default locale is English, so a
        // comparer that leaves the locale out (as matrix-js-sdk's `compare` does) would put Å with A.
        jest.isolateModules(() => {
            const {
                AlphabeticAlgorithm,
                // eslint-disable-next-line @typescript-eslint/no-var-requires
            } = require("../../../../src/stores/room-list/algorithms/tag-sorting/AlphabeticAlgorithm");
            algorithm = new AlphabeticAlgorithm();
        });
    });

    afterAll(() => {
        restoreLocale();
    });

    beforeEach(() => {
        client = stubClient();
    });

    const names = (rooms: Room[]): string[] => rooms.map((r) => r.name);

    it("sorts rooms A-Z with Æ, Ø and Å after Z, even where the browser's language is English", () => {
        const rooms = ["Åsane", "Zebra", "Ørsta", "Aasen", "Bergen", "Ærfugl"].map((name, i) =>
            mkStubRoom(`!room${i}:example.org`, name, client),
        );

        expect(names(algorithm.sortRooms(rooms, DefaultTagID.Favourite))).toEqual([
            "Aasen",
            "Bergen",
            "Zebra",
            "Ærfugl",
            "Ørsta",
            "Åsane",
        ]);
    });
});
