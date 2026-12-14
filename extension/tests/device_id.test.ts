import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { getOrCreateDeviceId, STORAGE_KEYS } from "../src/shared/storage.ts";

const store: Record<string, unknown> = {};

function installFakeChrome(): void {
  const pick = (keys?: string | string[]) => {
    const list = keys === undefined ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, store[k]]));
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: async (keys?: string | string[]) => pick(keys),
        set: async (obj: Record<string, unknown>) => void Object.assign(store, obj),
        remove: async (keys: string | string[]) => {
          for (const k of ([] as string[]).concat(keys)) delete store[k];
        },
      },
    },
  };
}

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  installFakeChrome();
});

test("each browser creates its own device id and keeps it", async () => {
  const first = await getOrCreateDeviceId();
  assert.match(first, /^[0-9a-f-]{36}$/);
  assert.equal(await getOrCreateDeviceId(), first);
  assert.equal(store[STORAGE_KEYS.DEVICE_ID], first);
});

test("simultaneous calls never produce two different ids", async () => {
  const ids = await Promise.all([getOrCreateDeviceId(), getOrCreateDeviceId(), getOrCreateDeviceId()]);
  assert.equal(new Set(ids).size, 1);
});

test("a browser that was using a shared id goes back to its own id and must pair again", async () => {
  const sharedWithOtherBrowser = "73727338-d521-4276-827d-022a76f7b47f";
  Object.assign(store, {
    [STORAGE_KEYS.DEVICE_ID]: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
    deviceIdOverride: sharedWithOtherBrowser,
    [STORAGE_KEYS.DEVICE_TOKEN]: "flt_dev_token_for_the_shared_device",
    [STORAGE_KEYS.SERVER_DEVICE_ID]: "server-device-id",
    [STORAGE_KEYS.ASSIGNED_USER]: { id: "u1", display_name: "prady" },
    [STORAGE_KEYS.PAIRED_AT]: "2026-12-14T14:25:15Z",
    [STORAGE_KEYS.API_BASE_URL]: "http://localhost:8000",
  });

  assert.equal(await getOrCreateDeviceId(), "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa");
  assert.equal("deviceIdOverride" in store, false);
  // The pairing belonged to the shared device, so it is dropped; the server address is kept.
  assert.equal(STORAGE_KEYS.DEVICE_TOKEN in store, false);
  assert.equal(STORAGE_KEYS.ASSIGNED_USER in store, false);
  assert.equal(store[STORAGE_KEYS.API_BASE_URL], "http://localhost:8000");
});

test("the browser that originally owned the id keeps its pairing", async () => {
  const own = "73727338-d521-4276-827d-022a76f7b47f";
  Object.assign(store, {
    [STORAGE_KEYS.DEVICE_ID]: own,
    deviceIdOverride: own,
    [STORAGE_KEYS.DEVICE_TOKEN]: "flt_dev_token",
  });
  assert.equal(await getOrCreateDeviceId(), own);
  assert.equal("deviceIdOverride" in store, false);
  assert.equal(store[STORAGE_KEYS.DEVICE_TOKEN], "flt_dev_token");
});
