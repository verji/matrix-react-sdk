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

/**
 * VERJI: makes English the default locale for collation in this test file, until the returned
 * function undoes it.
 *
 * A collator built with no locale, and `localeCompare` called with none, follow the machine's own
 * locale. On a Norwegian machine that already sorts Æ, Ø and Å after Z, so a test of the Norwegian
 * alphabet would pass there even for code that leaves the locale out. Node ignores LANG and LC_ALL
 * on Windows, so this replaces `Intl.Collator`, and spies on `String.prototype.localeCompare`, to
 * fill in "en" where no locale is given. A collator that a module builds when it loads takes this up
 * only if the module is loaded after this is called, e.g. inside `jest.isolateModules`.
 */
export function setEnglishAsDefaultLocale(): () => void {
    const RealCollator = Intl.Collator;
    // `[]`, like a missing locale, means the default one.
    const orEnglish = (locales?: Intl.LocalesArgument): Intl.LocalesArgument =>
        locales === undefined || (Array.isArray(locales) && locales.length === 0) ? "en" : locales;
    const realLocaleCompare = String.prototype.localeCompare;

    const EnglishDefaultCollator = function (
        locales?: Intl.LocalesArgument,
        options?: Intl.CollatorOptions,
    ): Intl.Collator {
        return new RealCollator(orEnglish(locales), options);
    } as unknown as typeof Intl.Collator;
    Object.defineProperty(EnglishDefaultCollator, "prototype", { value: RealCollator.prototype });
    EnglishDefaultCollator.supportedLocalesOf = RealCollator.supportedLocalesOf;

    Intl.Collator = EnglishDefaultCollator;
    const localeCompare = jest.spyOn(String.prototype, "localeCompare").mockImplementation(function (
        this: string,
        that: string,
        locales?: Intl.LocalesArgument,
        options?: Intl.CollatorOptions,
    ): number {
        return realLocaleCompare.call(this, that, orEnglish(locales), options);
    });

    return () => {
        Intl.Collator = RealCollator;
        localeCompare.mockRestore();
    };
}
