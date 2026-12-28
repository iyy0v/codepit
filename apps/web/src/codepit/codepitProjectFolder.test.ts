import { describe, expect, it } from "vite-plus/test";

import {
  chosenFolderPath,
  projectFolderName,
  projectFolderPath,
  typedFolderName,
} from "./codepitProjectFolder";

describe("projectFolderName", () => {
  it("turns spaces into dashes and trims", () => {
    expect(projectFolderName("  Demo   App ")).toBe("Demo-App");
  });

  it("drops path separators and characters file systems refuse", () => {
    expect(projectFolderName("shop/api:v2?")).toBe("shopapiv2");
    expect(projectFolderName("..\\hidden")).toBe("hidden");
  });

  it("is empty when nothing usable is left", () => {
    expect(projectFolderName(" / \\ ")).toBe("");
  });
});

describe("projectFolderPath", () => {
  it("joins the location and the folder", () => {
    expect(projectFolderPath("~/Work/", "Demo-App")).toBe("~/Work/Demo-App");
    expect(projectFolderPath("/srv", "api")).toBe("/srv/api");
  });

  it("puts it in the home folder without a location", () => {
    expect(projectFolderPath("", "x")).toBe("~/x");
    expect(projectFolderPath("~", "x")).toBe("~/x");
  });
});

describe("typedFolderName", () => {
  it("keeps a dash typed at the end, so my-app can be typed", () => {
    expect(typedFolderName("my-")).toBe("my-");
    expect(typedFolderName("my app")).toBe("my-app");
  });

  it("drops refused characters as they are typed", () => {
    expect(typedFolderName("a/b:c")).toBe("abc");
  });
});

describe("chosenFolderPath", () => {
  const listed = {
    canBrowse: true,
    listedPath: "/home/me/Work",
    exactEntryPath: null,
    platform: "Linux",
  };

  it("opens the listed folder, with ~ resolved", () => {
    expect(chosenFolderPath({ ...listed, query: "~/Work/" })).toBe("/home/me/Work");
  });

  it("opens nothing for a half-typed or missing folder", () => {
    expect(chosenFolderPath({ ...listed, query: "/home/me/Work/sh" })).toBeNull();
    expect(chosenFolderPath({ ...listed, query: "/nope/", listedPath: null })).toBeNull();
  });

  it("takes only a full path when folders can't be listed", () => {
    const blind = { ...listed, canBrowse: false, listedPath: null };
    expect(chosenFolderPath({ ...blind, query: "/srv/api" })).toBe("/srv/api");
    expect(chosenFolderPath({ ...blind, query: "~/api" })).toBeNull();
  });
});
