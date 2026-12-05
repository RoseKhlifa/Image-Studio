import assert from "node:assert/strict";
import test from "node:test";

const choices = await import("../src/lib/modelChoices.ts");
const upstreamModels = await import("../src/lib/upstreamModels.ts");

function profile(overrides = {}) {
  return { provider: "openai", apiMode: "images", textModelID: "", imageModelID: "", ...overrides };
}

const catalog = upstreamModels.buildUpstreamModelCatalog([
  { id: "gpt-image-2.6-sunburst" },
  { id: "gpt-image-2.6-flare" },
  { id: "gpt-image-2" },
  { id: "gpt-6-sol" },
  { id: "gpt-5.5" },
]);

function ids(rows) {
  return rows.map((row) => `${row.kind}:${row.id}${row.current ? "*" : ""}`);
}

test("the request model slot follows the protocol", () => {
  const images = choices.requestModelSlot(profile({ imageModelID: " gpt-image-2 " }));
  assert.equal(images.field, "imageModelID");
  assert.equal(images.value, "gpt-image-2");
  assert.equal(images.effective, "gpt-image-2");

  const responses = choices.requestModelSlot(profile({ apiMode: "responses", imageModelID: "gpt-image-2" }));
  assert.equal(responses.field, "textModelID");
  assert.equal(responses.value, "");
  assert.equal(responses.effective, "gpt-6-sol");
  assert.equal(responses.recommended, "");

  const google = choices.requestModelSlot(profile({ provider: "google" }));
  assert.equal(google.field, "imageModelID");
  assert.equal(google.recommended, "gemini-3.1-flash-image");
  // An empty Google model really is sent as the OpenAI default.
  assert.equal(google.effective, "gpt-image-2.6-sunburst");
});

test("an empty field checks the default row and lists image models", () => {
  const slot = choices.requestModelSlot(profile());
  const { rows } = choices.buildModelChoices(slot, catalog, [], "");
  assert.deepEqual(ids(rows), [
    "reset:gpt-image-2.6-sunburst*",
    "upstream:gpt-image-2.6-flare",
    "upstream:gpt-image-2",
  ]);
  assert.equal(rows[0].pick, "");
});

test("an explicit default id checks the default row instead of repeating it", () => {
  const slot = choices.requestModelSlot(profile({ imageModelID: "gpt-image-2.6-sunburst" }));
  const { rows } = choices.buildModelChoices(slot, catalog, ["GPT-IMAGE-2.6-SUNBURST"], "");
  assert.deepEqual(ids(rows), [
    "reset:gpt-image-2.6-sunburst*",
    "upstream:gpt-image-2.6-flare",
    "upstream:gpt-image-2",
  ]);
});

test("the current model leads the recent rows and leaves the upstream ones", () => {
  const slot = choices.requestModelSlot(profile({ imageModelID: "gpt-image-2.6-flare" }));
  const { rows } = choices.buildModelChoices(slot, catalog, ["relay-image-x", "GPT-IMAGE-2.6-FLARE"], "");
  assert.deepEqual(ids(rows), [
    "reset:gpt-image-2.6-sunburst",
    "recent:gpt-image-2.6-flare*",
    "recent:relay-image-x",
    "upstream:gpt-image-2",
  ]);
});

test("Responses lists text models", () => {
  const slot = choices.requestModelSlot(profile({ apiMode: "responses", textModelID: "gpt-5.5" }));
  const { rows } = choices.buildModelChoices(slot, catalog, [], "");
  assert.deepEqual(ids(rows), ["reset:gpt-6-sol", "recent:gpt-5.5*"]);
});

test("Google gets a recommended row that writes its explicit id", () => {
  const slot = choices.requestModelSlot(profile({ provider: "google", imageModelID: "gemini-3.1-flash-image" }));
  const { rows } = choices.buildModelChoices(slot, null, ["gemini-3.1-flash-image", "gemini-2.5-flash-image"], "");
  assert.deepEqual(ids(rows), ["reset:gemini-3.1-flash-image*", "recent:gemini-2.5-flash-image"]);
  assert.equal(rows[0].pick, "gemini-3.1-flash-image");
});

test("searching filters every section and offers the typed id once", () => {
  const slot = choices.requestModelSlot(profile());
  const flare = choices.buildModelChoices(slot, catalog, ["relay-image-x"], "flare");
  assert.deepEqual(ids(flare.rows), ["upstream:gpt-image-2.6-flare", "custom:flare"]);

  const exact = choices.buildModelChoices(slot, catalog, [], "GPT-IMAGE-2");
  // Substring search also keeps the 2.6 models; Enter still lands on the exact id.
  assert.deepEqual(ids(exact.rows), [
    "reset:gpt-image-2.6-sunburst*",
    "upstream:gpt-image-2.6-flare",
    "upstream:gpt-image-2",
  ]);
  assert.equal(exact.rows[choices.defaultActiveRow(exact.rows, "GPT-IMAGE-2")].id, "gpt-image-2");

  const custom = choices.buildModelChoices(slot, catalog, [], "my-relay-model");
  assert.deepEqual(ids(custom.rows), ["custom:my-relay-model"]);
  assert.equal(custom.rows[0].pick, "my-relay-model");
});

test("Enter takes the exact match, else the first row, else the current model", () => {
  const slot = choices.requestModelSlot(profile({ imageModelID: "gpt-image-2" }));
  const all = choices.buildModelChoices(slot, catalog, [], "");
  assert.equal(all.rows[choices.defaultActiveRow(all.rows, "")].id, "gpt-image-2");

  const partial = choices.buildModelChoices(slot, catalog, [], "image-2.6");
  // The typed-id row is offered last and does not take Enter from real matches.
  assert.equal(partial.rows.at(-1).kind, "custom");
  assert.equal(choices.defaultActiveRow(partial.rows, "image-2.6"), 0);

  const onlyCustom = choices.buildModelChoices(slot, catalog, [], "relay-x");
  assert.equal(onlyCustom.rows[choices.defaultActiveRow(onlyCustom.rows, "relay-x")].kind, "custom");

  const exact = choices.buildModelChoices(slot, catalog, [], "gpt-image-2.6-flare");
  assert.equal(exact.rows[choices.defaultActiveRow(exact.rows, "gpt-image-2.6-flare")].id, "gpt-image-2.6-flare");

  assert.equal(choices.defaultActiveRow([], "x"), -1);
});

test("long upstream lists are cut and counted", () => {
  const many = upstreamModels.buildUpstreamModelCatalog(
    Array.from({ length: 75 }, (_, index) => ({ id: `gpt-image-x-${String(index).padStart(2, "0")}` })),
  );
  const slot = choices.requestModelSlot(profile());
  const { rows, hiddenUpstream } = choices.buildModelChoices(slot, many, [], "");
  assert.equal(rows.filter((row) => row.kind === "upstream").length, choices.UPSTREAM_MODEL_ROW_LIMIT);
  assert.equal(hiddenUpstream, 75 - choices.UPSTREAM_MODEL_ROW_LIMIT);
});

test("recent picks keep the newest first without duplicates", () => {
  assert.deepEqual(choices.rememberRecentModel(["a", "b", "c"], "B"), ["B", "a", "c"]);
  assert.deepEqual(choices.rememberRecentModel(["a", " ", "b"], ""), ["a", "b"]);
  assert.deepEqual(choices.rememberRecentModel(["a", "b"], "c", 2), ["c", "a"]);
});
