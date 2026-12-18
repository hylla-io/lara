import { expect, test } from "bun:test";
import { dataUrlParts, photoSize } from "./photo.ts";

test("a large photo is scaled so its longer side fits; a small one keeps its size", () => {
  expect(photoSize(4000, 3000)).toEqual({ width: 2000, height: 1500 });
  expect(photoSize(1500, 3000)).toEqual({ width: 1000, height: 2000 });
  expect(photoSize(800, 600)).toEqual({ width: 800, height: 600 });
  expect(photoSize(0, 600)).toEqual({ width: 0, height: 0 });
});

test("a data URL is split into a media type and base64 data; other kinds are refused", () => {
  expect(dataUrlParts("data:image/jpeg;base64,QUJD")).toEqual({ mediaType: "image/jpeg", data: "QUJD" });
  expect(dataUrlParts("data:image/PNG;base64,QQ==")).toEqual({ mediaType: "image/png", data: "QQ==" });
  expect(dataUrlParts("data:image/heic;base64,QUJD")).toBeUndefined();
  // The server's reader refuses a GIF, so the page does not send one.
  expect(dataUrlParts("data:image/gif;base64,R0lG")).toBeUndefined();
  expect(dataUrlParts("data:text/html;base64,PGI+")).toBeUndefined();
  expect(dataUrlParts("https://example.invalid/x.jpg")).toBeUndefined();
});
