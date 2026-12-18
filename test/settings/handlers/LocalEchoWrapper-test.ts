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

// VERJI: a watcher reads a setting back when it is told of a change; after a failed save it must read the stored
// value, not the one that failed (verji/verji-src#2838).

import { defer, IDeferred } from "matrix-js-sdk/src/utils";

import LocalEchoWrapper from "../../../src/settings/handlers/LocalEchoWrapper";
import SettingsHandler from "../../../src/settings/handlers/SettingsHandler";
import { SettingLevel } from "../../../src/settings/SettingLevel";
import { WatchManager } from "../../../src/settings/WatchManager";

// a handler whose saves finish when the test says so, as a homeserver's would
class SlowHandler extends SettingsHandler {
    public readonly watchers = new WatchManager();
    public stored: Record<string, any> = {};
    public saves: IDeferred<void>[] = [];

    public getValue(settingName: string, roomId: string | null): any {
        return this.stored[`${settingName}|${roomId}`];
    }

    public async setValue(settingName: string, roomId: string | null, newValue: any): Promise<void> {
        const save = defer<void>();
        this.saves.push(save);
        await save.promise;
        this.stored[`${settingName}|${roomId}`] = newValue;
    }

    public canSetValue(): boolean {
        return true;
    }

    public isSupported(): boolean {
        return true;
    }
}

describe("LocalEchoWrapper (VERJI)", () => {
    const setting = "aSetting";
    const roomId = "!space:server";
    let handler: SlowHandler;
    let wrapper: LocalEchoWrapper;
    // what a watcher reads back each time it is told of a change
    let readBack: any[];

    beforeEach(() => {
        handler = new SlowHandler();
        handler.stored[`${setting}|${roomId}`] = "stored";
        wrapper = new LocalEchoWrapper(handler, SettingLevel.ROOM_ACCOUNT);
        readBack = [];
        handler.watchers.watchSetting(setting, roomId, () => readBack.push(wrapper.getValue(setting, roomId)));
    });

    it("shows a new value at once, while it is being saved", async () => {
        const saved = wrapper.setValue(setting, roomId, "new");

        expect(wrapper.getValue(setting, roomId)).toBe("new");
        expect(readBack).toEqual(["new"]);

        handler.saves[0].resolve();
        await saved;
        expect(wrapper.getValue(setting, roomId)).toBe("new");
    });

    it("tells its watchers of the stored value when a save fails, and they read that value back", async () => {
        const saved = wrapper.setValue(setting, roomId, "new");

        handler.saves[0].reject(new Error("offline"));
        await saved;

        expect(readBack).toEqual(["new", "stored"]);
        expect(wrapper.getValue(setting, roomId)).toBe("stored");
    });

    it("keeps showing a later value when an earlier save of the same setting fails", async () => {
        const first = wrapper.setValue(setting, roomId, "new");
        const second = wrapper.setValue(setting, roomId, "later");

        handler.saves[0].reject(new Error("offline"));
        await first;

        expect(wrapper.getValue(setting, roomId)).toBe("later");

        handler.saves[1].resolve();
        await second;
    });
});
