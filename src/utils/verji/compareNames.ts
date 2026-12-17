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
 * VERJI: the Norwegian alphabet, so Æ, Ø and Å come after Z for every user (verji/verji-src#2837).
 *
 * matrix-js-sdk's `compare` builds its collator with no locale, so it follows the browser's language:
 * with an English browser "Åsane" sorts with A and "Ørsta" with O, while the Norwegian menu promises
 * "A-Å". Verji's names are Norwegian, so the alphabet is Norwegian whatever the browser's or Verji's
 * language. The options are left at their defaults, as `compare`'s are, so the alphabet is the only
 * difference from it.
 */
const collator = new Intl.Collator("nb");

/**
 * The Unicode combining grapheme joiner. Collation ignores it, except that it keeps the letters on
 * either side from being read as one.
 */
const COMBINING_GRAPHEME_JOINER = "\u034F";

/**
 * The Norwegian alphabet also reads "aa" as "å", the old spelling that phone books still sort by: it
 * would put "Aasen", "Aaron" and "AAA Regnskap" after Z. A user reads a list by the letters they see,
 * so two a's stay two a's. The collator also reads an "a" followed by an accented a ("Paál") as "å"
 * plus an accent, so the name is decomposed first, which puts the accent after its "a" where the
 * joiner can reach the pair; the collator decomposes anyway, so nothing else changes. A missing name
 * is read as text, as `Intl.Collator.compare` reads it, so it sorts as it did before rather than
 * throwing.
 */
function keepAaApart(name: string): string {
    return String(name)
        .normalize("NFD")
        .replace(/a(?=a)/gi, `$&${COMBINING_GRAPHEME_JOINER}`);
}

/** Compares two names A-Z by the Norwegian alphabet, for sorting. */
export function compareNames(a: string, b: string): number {
    return collator.compare(keepAaApart(a), keepAaApart(b));
}
