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

import { setEnglishAsDefaultLocale } from "../../test-utils/verji/englishDefaultLocale";

describe("compareNames", () => {
    let restoreLocale: () => void;
    let compareNames: (a: string, b: string) => number;

    beforeAll(() => {
        restoreLocale = setEnglishAsDefaultLocale();
        // Loaded after the default locale is English, so its collator follows it if it leaves the locale out.
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            compareNames = require("../../../src/utils/verji/compareNames").compareNames;
        });
    });

    afterAll(() => {
        restoreLocale();
    });

    it("runs where a collator with no locale is English, which puts Å with A", () => {
        expect(["Bergen", "Åsane"].sort(new Intl.Collator().compare)).toEqual(["Åsane", "Bergen"]);
        expect(["Bergen", "Åsane"].sort(new Intl.Collator([]).compare)).toEqual(["Åsane", "Bergen"]);
    });

    it("puts Æ, Ø and Å after Z, in that order", () => {
        expect(["Åsane", "Zebra", "Ørsta", "Bergen", "Ærfugl", "Oslo", "Abel"].sort(compareNames)).toEqual([
            "Abel",
            "Bergen",
            "Oslo",
            "Zebra",
            "Ærfugl",
            "Ørsta",
            "Åsane",
        ]);
    });

    it("keeps two a's two a's, so Aasen, Aaron and AAA Regnskap stay under A, not with Å", () => {
        expect(
            ["Zebra", "Åsane", "Aasen", "Kabel", "AAA Regnskap", "Kaare", "Aaron", "Abel"].sort(compareNames),
        ).toEqual(["AAA Regnskap", "Aaron", "Aasen", "Abel", "Kaare", "Kabel", "Zebra", "Åsane"]);
        expect(compareNames("Aasen", "Aasen")).toBe(0);
    });

    it("keeps an a and an accented a apart too, and reads a name the same however its accents are encoded", () => {
        const paalComposed = "Paál László";
        const paalDecomposed = "Paa\u0301l László";
        const aasaneDecomposed = "A\u030Asane";
        expect(["Påsen", "Zebra", aasaneDecomposed, "Pz", "Pabst", paalComposed].sort(compareNames)).toEqual([
            paalComposed,
            "Pabst",
            "Pz",
            "Påsen",
            "Zebra",
            aasaneDecomposed,
        ]);
        expect(compareNames(paalComposed, paalDecomposed)).toBe(0);
        expect(compareNames("Åsane", aasaneDecomposed)).toBe(0);
    });

    it("reads a missing name as text, as the collator does, rather than throwing", () => {
        const missing = undefined as unknown as string;
        expect(compareNames(missing, "undefined")).toBe(0);
        expect(compareNames(missing, "Zebra")).toBeLessThan(0);
    });

    it("sorts the other letters A-Z with case and accents as before, lower case first", () => {
        expect(
            ["second guest", "First Guest (v2)", "Second Guest v2", "café", "Bergen", "Cafe", "bergen"].sort(
                compareNames,
            ),
        ).toEqual(["bergen", "Bergen", "Cafe", "café", "First Guest (v2)", "second guest", "Second Guest v2"]);
    });
});
