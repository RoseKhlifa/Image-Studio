import assert from "node:assert/strict";
import test from "node:test";

const profiles = await import("../src/lib/profiles.ts");

function makeProfile(name) {
  return {
    id: name,
    name,
    apiMode: "responses",
    requestPolicy: "openai",
    baseURL: "",
    textModelID: "",
    imageModelID: "",
    reasoningEffort: "xhigh",
    concurrencyLimit: 0,
    createdAt: 1,
  };
}

test("default profile names start from 配置1 even when 主配置 exists", () => {
  assert.equal(profiles.nextDefaultProfileName([makeProfile("主配置")]), "配置1");
});

test("default profile names use the first available numeric slot", () => {
  assert.equal(
    profiles.nextDefaultProfileName([
      makeProfile("主配置"),
      makeProfile("配置1"),
      makeProfile("配置3"),
    ]),
    "配置2",
  );
});

test("blank profiles use sequential default names", () => {
  const existing = [makeProfile("配置1")];
  assert.equal(profiles.makeBlankProfile("images", existing).name, "配置2");
});

test("blank responses profile defaults reasoning effort to xhigh", () => {
  assert.equal(profiles.makeBlankProfile("responses").reasoningEffort, "xhigh");
});

test("legacy profiles without reasoningEffort normalize to xhigh", () => {
  const parsed = profiles.tryParseProfile({
    id: "p1",
    name: "配置1",
    apiMode: "responses",
    requestPolicy: "openai",
    baseURL: "",
    textModelID: "",
    imageModelID: "",
    concurrencyLimit: 0,
    createdAt: 1,
  });
  assert.equal(parsed?.reasoningEffort, "xhigh");
});

test("legacy profiles preserve fallbackProfileId when present", () => {
  const parsed = profiles.tryParseProfile({
    id: "p1",
    name: "配置1",
    apiMode: "responses",
    requestPolicy: "openai",
    baseURL: "",
    textModelID: "",
    imageModelID: "",
    reasoningEffort: "xhigh",
    concurrencyLimit: 0,
    fallbackProfileId: "backup-profile",
    createdAt: 1,
  });
  assert.equal(parsed?.fallbackProfileId, "backup-profile");
});

test("AI profile selection stays independent from the active image profile", () => {
  const imageProfile = { ...makeProfile("image"), apiMode: "images" };
  const aiProfile = makeProfile("ai");
  assert.equal(profiles.pickAIProfile([imageProfile, aiProfile], "ai", "image")?.id, "ai");
});

test("any OpenAI-compatible profile can serve AI, whatever its image API; Google / Grok cannot", () => {
  assert.equal(profiles.canServeAI({ provider: "openai" }), true);
  assert.equal(profiles.canServeAI({}), true);
  assert.equal(profiles.canServeAI({ ...makeProfile("relay"), apiMode: "images" }), true);
  assert.equal(profiles.canServeAI({ provider: "google" }), false);
  assert.equal(profiles.canServeAI({ provider: "grok" }), false);
  assert.equal(profiles.canServeAI(null), false);
});

test("with nothing pinned the AI channel follows the active image profile", () => {
  const imageA = { ...makeProfile("image-a"), apiMode: "images" };
  const imageB = { ...makeProfile("image-b"), apiMode: "images" };
  assert.equal(profiles.pickAIProfile([imageA, imageB], "", "image-a")?.id, "image-a");
  assert.equal(profiles.pickAIProfile([imageA, imageB], "", "image-b")?.id, "image-b");
  assert.equal(profiles.describeAIChannel([imageA, imageB], "", "image-b").kind, "follow");
});

test("a stale or unusable AI pin reverts to follow and never jumps to another profile", () => {
  const google = { ...makeProfile("google"), apiMode: "images", provider: "google" };
  const relay = { ...makeProfile("relay"), apiMode: "images" };
  const other = makeProfile("other");

  // The pinned profile was deleted: follow the active one, not "other".
  assert.equal(profiles.normalizeAIProfileId([relay, other], "missing"), "");
  assert.equal(profiles.pickAIProfile([relay, other], "missing", "relay")?.id, "relay");

  // The pinned profile became Google: back to follow.
  assert.equal(profiles.normalizeAIProfileId([google, relay], "google"), "");

  // The active profile is Google and nothing is pinned: unavailable, with a reason.
  assert.equal(profiles.pickAIProfile([google, relay], "", "google"), null);
  const state = profiles.describeAIChannel([google, relay], "", "google");
  assert.equal(state.kind, "follow-unavailable");
  assert.match(profiles.aiChannelUnavailableReason(state), /「google」是 Google Gemini/);
  assert.equal(profiles.aiChannelUnavailableReason(profiles.describeAIChannel([], "", "")), "还没有上游配置");

  // An explicit pin wins over the active profile.
  assert.equal(profiles.describeAIChannel([google, relay], "relay", "google").kind, "explicit");
  assert.equal(profiles.pickAIProfile([google, relay], "relay", "google")?.id, "relay");
});

test("AI text model defaults to gpt-6-sol", () => {
  assert.equal(profiles.DEFAULT_TEXT_MODEL, "gpt-6-sol");
  assert.equal(profiles.aiTextModelOf({ textModelID: "  " }), "gpt-6-sol");
  assert.equal(profiles.aiTextModelOf({ textModelID: "gpt-5.5" }), "gpt-5.5");
});

test("new profiles generate through the Images API by default", () => {
  assert.equal(profiles.makeBlankProfile().apiMode, "images");
});
