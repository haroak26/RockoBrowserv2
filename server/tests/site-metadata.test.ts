import test from "node:test";
import assert from "node:assert/strict";
import { parseSiteMetadata } from "../lib/site-metadata";

test("reads Open Graph metadata and the icon link", () => {
  const html = `<html><head>
    <title>Acme — Launch faster</title>
    <meta property="og:site_name" content="Acme">
    <meta property="og:title" content="Acme — Launch faster">
    <meta property="og:description" content="Launch your beta in minutes.">
    <meta name="description" content="Acme helps teams run waitlists and launch faster than ever.">
    <link rel="icon" type="image/png" href="/icon.png">
  </head></html>`;

  const meta = parseSiteMetadata(html);
  assert.equal(meta.name, "Acme");
  assert.equal(meta.tagline, "Launch faster");
  assert.equal(meta.description, "Acme helps teams run waitlists and launch faster than ever.");
  assert.equal(meta.faviconHref, "/icon.png");
});

test("falls back to the document title for the name and headline", () => {
  const html = `<html><head><title>Northwind | The waitlist tool</title></head></html>`;

  const meta = parseSiteMetadata(html);
  assert.equal(meta.name, "Northwind");
  assert.equal(meta.tagline, "The waitlist tool");
  assert.equal(meta.description, null);
  assert.equal(meta.faviconHref, null);
});

test("keeps the tagline null when the title is only the brand", () => {
  const html = `<html><head>
    <meta property="og:site_name" content="Acme">
    <meta property="og:title" content="Acme">
    <meta name="description" content="Acme helps teams launch faster.">
  </head></html>`;

  const meta = parseSiteMetadata(html);
  assert.equal(meta.name, "Acme");
  assert.equal(meta.tagline, null);
  assert.equal(meta.description, "Acme helps teams launch faster.");
});

test("never copies the description into the tagline", () => {
  const html = `<html><head>
    <meta name="description" content="A longer explanation of what the product does for teams.">
    <meta property="og:description" content="Short and punchy.">
  </head></html>`;

  const meta = parseSiteMetadata(html);
  assert.equal(meta.tagline, null);
  assert.equal(meta.description, "A longer explanation of what the product does for teams.");
});

test("decodes entities and matches attributes regardless of order", () => {
  const html = `<html><head>
    <meta content="Waitlists &amp; communities, all in one." name="description">
    <meta content="Tom &amp; Jerry's Tool" property="og:title">
  </head></html>`;

  const meta = parseSiteMetadata(html);
  assert.equal(meta.name, "Tom & Jerry's Tool");
  assert.equal(meta.description, "Waitlists & communities, all in one.");
  assert.equal(meta.tagline, null);
});

test("uses the og:title headline even when it shares the meta description", () => {
  const html = `<html><head>
    <meta property="og:site_name" content="Northwind">
    <meta property="og:title" content="Northwind | The waitlist tool">
    <meta name="description" content="Northwind helps teams run waitlists.">
    <meta property="og:description" content="Northwind helps teams run waitlists.">
  </head></html>`;

  const meta = parseSiteMetadata(html);
  assert.equal(meta.name, "Northwind");
  assert.equal(meta.tagline, "The waitlist tool");
  assert.equal(meta.description, "Northwind helps teams run waitlists.");
});

test("truncates long values at word boundaries with an ellipsis", () => {
  const long = "word ".repeat(150).trim();
  const html = `<html><head><meta name="description" content="${long}"></head></html>`;

  const meta = parseSiteMetadata(html);
  assert.ok(meta.description);
  assert.ok(meta.description.length <= 600);
  assert.ok(meta.description.endsWith("…"));
  assert.ok(!meta.description.includes("wordword"));
});

test("reads the theme colour as the brand colour", () => {
  const html = `<html><head><meta name="theme-color" content="#E71D36"></head></html>`;
  assert.equal(parseSiteMetadata(html).brandColor, "#e71d36");
});

test("falls back to a brand CSS variable for the colour", () => {
  const html = `<html><head><style>:root { --brand: #0B835B; }</style></head></html>`;
  assert.equal(parseSiteMetadata(html).brandColor, "#0b835b");
});

test("ignores neutral theme colours used as page backgrounds", () => {
  const html = `<html><head>
    <meta name="theme-color" content="#FAFAFA" media="(prefers-color-scheme: light)">
    <meta name="theme-color" content="#000" media="(prefers-color-scheme: dark)">
  </head></html>`;
  assert.equal(parseSiteMetadata(html).brandColor, null);
});

test("picks the canonical brand ramp step over light tints", () => {
  const html = `<html><head><style>:root {
    --color-brand-25: #f5f5ff;
    --color-brand-50A: #acacff1f;
    --color-brand-500: #665efd;
  }</style></head></html>`;
  assert.equal(parseSiteMetadata(html).brandColor, "#665efd");
});

test("prefers a named brand token over a generic accent", () => {
  const html = `<html><head><style>:root {
    --color-brand-bg: #5e6ad2;
    --color-accent: #7170ff;
  }</style></head></html>`;
  assert.equal(parseSiteMetadata(html).brandColor, "#5e6ad2");
});

test("reads a mask icon colour when no brand token exists", () => {
  const html = `<html><head><link rel="mask-icon" href="/icon.svg" color="#E71D36"></head></html>`;
  assert.equal(parseSiteMetadata(html).brandColor, "#e71d36");
});

test("returns nulls when the page has no metadata", () => {
  const meta = parseSiteMetadata("<html><body>hello</body></html>");
  assert.deepEqual(meta, {
    name: null,
    tagline: null,
    description: null,
    brandColor: null,
    faviconHref: null,
  });
});
