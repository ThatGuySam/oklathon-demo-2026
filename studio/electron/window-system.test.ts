import { expect, test } from "bun:test";
import { x11Restart } from "./window-system";

const both = { WAYLAND_DISPLAY: "wayland-1", DISPLAY: ":1" };

test("a direct start on Wayland starts again with X11, and only once", () => {
  const again = x11Restart(["/opt/studio", "--settings", "a.json"], both, "linux");
  expect(again).toEqual(["/opt/studio", "--ozone-platform=x11", "--settings", "a.json"]);
  expect(x11Restart(again!, both, "linux")).toBeNull();
});

test("some desktops only name the session type", () => {
  expect(x11Restart(["studio"], { XDG_SESSION_TYPE: "wayland", DISPLAY: ":0" }, "linux")).not.toBeNull();
});

test("the option goes before --cli, whose words belong to the command", () => {
  expect(x11Restart(["electron", ".", "--cli", "displays"], both, "linux")).toEqual([
    "electron", "--ozone-platform=x11", ".", "--cli", "displays",
  ]);
});

test("nothing changes on X11, without XWayland, on other systems, or when someone chose", () => {
  expect(x11Restart(["studio"], { DISPLAY: ":0", XDG_SESSION_TYPE: "x11" }, "linux")).toBeNull();
  expect(x11Restart(["studio"], { WAYLAND_DISPLAY: "wayland-1" }, "linux")).toBeNull();
  expect(x11Restart(["studio"], both, "darwin")).toBeNull();
  expect(x11Restart(["studio", "--ozone-platform=headless"], both, "linux")).toBeNull();
  expect(x11Restart(["studio", "--ozone-platform=wayland"], both, "linux")).toBeNull();
});
