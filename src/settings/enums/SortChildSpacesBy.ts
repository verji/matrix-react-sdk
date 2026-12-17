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
 * VERJI: how the space panel lists a space's child spaces, the user's choice per space
 * (`Spaces.sortChildSpacesBy`, verji/verji-src#2838). The values are stored in the space's room account data.
 */
export enum SortChildSpacesBy {
    /**
     * The order SpaceStore gives: by the `order` of each `m.space.child`, then by when that event was sent. Verji
     * sets no `order`, so this is the order the child spaces were added in, oldest first.
     */
    DateAdded = "date_added",
    /** A-Z by name, by the Norwegian alphabet. */
    Name = "name",
}
