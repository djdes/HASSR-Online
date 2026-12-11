import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { localVideoPath, videoDownloadUrl } from "./ensure-video";

test("localVideoPath: workDir/videos/<id>.mp4, обход каталогов запрещён", () => {
  assert.equal(localVideoPath("W", "abc123"), path.join("W", "videos", "abc123.mp4"));
  assert.throws(() => localVideoPath("W", "../x"));
  assert.throws(() => localVideoPath("W", ""));
});

test("videoDownloadUrl: id и lease экранируются", () => {
  assert.equal(videoDownloadUrl("https://wesetup.ru/", "a1", "l&=1"), "https://wesetup.ru/api/weekly-video/agent/video?id=a1&lease=l%26%3D1");
});
