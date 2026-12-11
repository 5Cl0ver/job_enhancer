import { describe, expect, it } from "vitest";
import { type Bot, botCardSummary } from "@/lib/bots";

/** A bot made in the Welcome (spec 070 C): no place of its own, so it uses
 * the profile's ("Near or remote", Hillsboro). The card said "anywhere". */
const welcomeBot = {
  titles: ["IT Support Specialist"],
  place: null,
  radius: null,
  radius_unit: "mi",
  remote: null,
  min_pay: null,
  schedule: { mode: "weekdays", time: "08:00", tz: "UTC" },
  effective: {
    min_pay: null,
    min_pay_from: "profile",
    place: { text: "Hillsboro, OR", country: "US" },
    place_from: "profile",
    radius: 25,
    radius_unit: "mi",
    radius_from: "profile",
    remote: "any",
    remote_from: "profile",
    avoid_words: [],
    skip_companies: [],
  },
} as unknown as Bot;

describe("a bot card says where the bot really looks", () => {
  it("uses the profile's place when the bot has none of its own", () => {
    expect(botCardSummary(welcomeBot)).toBe(
      "IT Support Specialist within 25 mi of Hillsboro, OR or remote, every weekday at 8:00",
    );
  });

  it("keeps the bot's own place when it has one", () => {
    const own = {
      ...welcomeBot,
      place: { text: "Beaverton, OR" },
      radius: 10,
      remote: "no",
      effective: { ...welcomeBot.effective, place: { text: "Beaverton, OR" }, radius: 10, remote: "no" },
    } as unknown as Bot;
    expect(botCardSummary(own)).toBe(
      "IT Support Specialist within 10 mi of Beaverton, OR, on-site only, every weekday at 8:00",
    );
  });

  it("says anywhere only when nothing is set anywhere", () => {
    const none = {
      ...welcomeBot,
      effective: { ...welcomeBot.effective, place: null, radius: null },
    } as unknown as Bot;
    expect(botCardSummary(none)).toBe("IT Support Specialist anywhere, every weekday at 8:00");
  });
});
