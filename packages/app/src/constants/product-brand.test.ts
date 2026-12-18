import { describe, expect, it } from "vitest";
import { replaceProductName } from "./product-brand";

describe("Pulse product branding", () => {
  it("brands translated product references without duplicating an existing suffix", () => {
    expect(replaceProductName("Welcome to Paseo", true)).toBe("Welcome to Paseo Pulse");
    expect(replaceProductName("Paseo Pulse settings", true)).toBe("Paseo Pulse settings");
    expect(replaceProductName("Welcome to Paseo", false)).toBe("Welcome to Paseo");
  });
});
