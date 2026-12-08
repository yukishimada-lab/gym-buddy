import { afterEach, describe, expect, it, vi } from "vitest";
import { bearerToken, readToken, todayInJapan } from "./mealWrite";

/**
 * 書き込み口の入り口まわりのテスト。
 *
 * 鍵の受け取り方でつまずくと「設定は合っているのに動かない」になり、
 * 原因が分かりにくい。受け取れる形をここで固定しておく。
 */

const withHeader = (value: string | null) =>
  new Request("https://example.com/api/mcp", {
    method: "POST",
    headers: value === null ? {} : { authorization: value },
  });

describe("bearerToken", () => {
  it("Bearer 付きを受け取る", () => {
    expect(bearerToken(withHeader("Bearer gb_abc123"))).toBe("gb_abc123");
  });

  it("大文字小文字は問わない", () => {
    expect(bearerToken(withHeader("bearer gb_abc123"))).toBe("gb_abc123");
    expect(bearerToken(withHeader("BEARER gb_abc123"))).toBe("gb_abc123");
  });

  it("鍵だけでも受け取る(Bearer の付け忘れで詰まらせない)", () => {
    expect(bearerToken(withHeader("gb_abc123"))).toBe("gb_abc123");
  });

  it("前後の空白は落とす", () => {
    expect(bearerToken(withHeader("  Bearer   gb_abc123  "))).toBe("gb_abc123");
  });

  it("ヘッダが無い・空なら null", () => {
    expect(bearerToken(withHeader(null))).toBeNull();
    expect(bearerToken(withHeader("   "))).toBeNull();
  });

  it("「Bearer」だけで鍵が無ければ null(Bearer を鍵にしない)", () => {
    expect(bearerToken(withHeader("Bearer"))).toBeNull();
    expect(bearerToken(withHeader("Bearer    "))).toBeNull();
    expect(bearerToken(withHeader("bearer"))).toBeNull();
  });

  it("Bearer 以外の方式は受け取らない", () => {
    expect(bearerToken(withHeader("Basic gb_abc123"))).toBeNull();
    expect(bearerToken(withHeader("Token gb_abc123"))).toBeNull();
  });
});

describe("readToken", () => {
  it("空白だけなら null", () => {
    expect(readToken("  ")).toBeNull();
    expect(readToken("")).toBeNull();
    expect(readToken(null)).toBeNull();
    expect(readToken(undefined)).toBeNull();
  });
});

describe("todayInJapan", () => {
  afterEach(() => vi.useRealTimers());

  it("日本時間で日付が変わる(UTC ではまだ前日でも翌日を返す)", () => {
    vi.useFakeTimers();
    // UTC 2026-12-07 15:30 = 日本時間 2026-12-08 00:30
    vi.setSystemTime(new Date("2026-12-07T15:30:00Z"));
    expect(todayInJapan()).toBe("2026-12-08");
  });

  it("日本時間でまだ同じ日なら、その日を返す", () => {
    vi.useFakeTimers();
    // UTC 2026-12-07 14:30 = 日本時間 2026-12-07 23:30
    vi.setSystemTime(new Date("2026-12-07T14:30:00Z"));
    expect(todayInJapan()).toBe("2026-12-07");
  });
});
