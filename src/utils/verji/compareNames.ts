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

/** Compares two names A-Z by the Norwegian alphabet, for sorting. */
export function compareNames(a: string, b: string): number {
    return collator.compare(a, b);
}
