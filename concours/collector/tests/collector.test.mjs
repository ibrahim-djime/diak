import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyTemporalStatus,
  deduplicate,
  extractPublicLinks,
  validateAnnouncement
} from "../core/collector.mjs";

test("classifies an expired deadline", () => {
  assert.equal(classifyTemporalStatus("2026-11-20", new Date("2026-12-16T12:00:00")), "closed");
});

test("classifies an upcoming deadline", () => {
  assert.equal(classifyTemporalStatus("2026-12-31", new Date("2026-12-16T12:00:00")), "open");
});

test("keeps a missing deadline as confirm", () => {
  assert.equal(classifyTemporalStatus(null), "confirm");
});

test("deduplicates by source URL", () => {
  const items = [
    { title: "A", sourceUrl: "https://example.test/a" },
    { title: "A duplicate", sourceUrl: "https://example.test/a" }
  ];
  assert.equal(deduplicate(items).length, 1);
});

test("extracts public HTML and PDF links", () => {
  const html = '<a href="https://example.test/info">Info</a><a href="/file.pdf">PDF</a>';
  assert.deepEqual(extractPublicLinks(html), ["https://example.test/info", "/file.pdf"]);
});

test("rejects an announcement without an institutional source", () => {
  const result = validateAnnouncement({ id: "one", title: "Test", category: "Concours d’entrée" });
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("missing_source_url"));
});
