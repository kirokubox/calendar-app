import test from "node:test";
import assert from "node:assert/strict";
import { isIos, isIosBrowserTab, persistMessage } from "../src/platform.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const PIXEL = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

test("iPhone・iPadの判定（iPadOSはMacを名乗るのでタッチの数で見る）", () => {
  assert.equal(isIos({ userAgent: IPHONE }), true);
  assert.equal(isIos({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }), true);
  assert.equal(isIos({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 }), false, "本物のMac");
  assert.equal(isIos({ userAgent: PIXEL, maxTouchPoints: 5 }), false);
});

test("iPhoneのブラウザのタブで開いているときだけ、ホーム画面に追加の案内を出す", () => {
  assert.equal(isIosBrowserTab({ userAgent: IPHONE }), true);
  assert.equal(isIosBrowserTab({ userAgent: IPHONE, standalone: true }), false, "ホーム画面のアプリ");
  assert.equal(isIosBrowserTab({ userAgent: IPHONE, displayStandalone: true }), false);
  assert.equal(isIosBrowserTab({ userAgent: PIXEL }), false, "Androidには出さない");
});

test("記録を消えにくくする設定の結果の1行", () => {
  assert.match(persistMessage(true), /消えにくい/);
  assert.match(persistMessage(false), /ホーム画面に追加/);
  assert.equal(persistMessage(null), persistMessage(false), "分からないときは注意の方を出す");
});
