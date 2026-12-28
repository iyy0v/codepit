import { describe, expect, it } from "vite-plus/test";

import {
  databaseForBranch,
  databasesOfFolders,
  globalDatabases,
  projectDatabases,
} from "./codepitDatabase.ts";

const shop = { id: "shop", folder: "/work/shop" };
const api = { id: "api", folder: "/work/shop/api" };
const other = { id: "other", folder: "/work/other" };
const shared = { id: "shared", folder: null };
const all = [shared, shop, api, other];

describe("projectDatabases / globalDatabases", () => {
  it("keeps a project's own connections apart from the global ones", () => {
    expect(projectDatabases(all, ["/work/shop/api"]).map(({ id }) => id)).toEqual(["shop", "api"]);
    expect(projectDatabases(all, ["/work/shop"]).map(({ id }) => id)).toEqual(["shop"]);
    expect(globalDatabases(all).map(({ id }) => id)).toEqual(["shared"]);
  });

  it("does not take a sibling folder for a parent", () => {
    expect(projectDatabases([{ id: "x", folder: "/work/sho" }], ["/work/shop"])).toEqual([]);
  });

  it("still lists everything a thread may use, its project's first", () => {
    expect(databasesOfFolders(all, ["/work/shop"]).map(({ id }) => id)).toEqual(["shop", "shared"]);
  });
});

describe("databaseForBranch", () => {
  const folders = ["/work/shop", "/work/shop-worktree"];
  const state = {
    links: [
      { folder: "/work/shop", branch: "dev", connectionId: "api" },
      { folder: "/work/other", branch: "main", connectionId: "other" },
    ],
    defaults: [{ folder: "/work/shop", connectionId: "shop" }],
  };

  it("uses the branch's link first", () => {
    expect(databaseForBranch(state, all, folders, "dev")).toEqual({
      connection: api,
      reason: "branch",
    });
  });

  it("falls back to the project default without a link, or without a branch", () => {
    expect(databaseForBranch(state, all, folders, "feature")?.connection).toBe(shop);
    expect(databaseForBranch(state, all, folders, null)).toEqual({
      connection: shop,
      reason: "default",
    });
  });

  it("ignores another project's links, and connections it was not given", () => {
    expect(databaseForBranch(state, all, folders, "main")?.reason).toBe("default");
    expect(databaseForBranch(state, [shop], folders, "dev")?.connection).toBe(shop);
  });

  it("answers null with neither a link nor a default", () => {
    expect(databaseForBranch({ links: [], defaults: [] }, all, folders, "dev")).toBeNull();
  });
});
