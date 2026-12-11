import test from "node:test";
import assert from "node:assert/strict";
import { buildContactConfirmationTemplate, buildContactTeamTemplate } from "../emailTemplates";

test("contact confirmation greets the sender and echoes their message", () => {
  const { html, text } = buildContactConfirmationTemplate("Jane Doe", "Billing question", "Hi team,\n\nHow do I upgrade?");

  assert.match(text, /Thanks for reaching out, Jane/);
  assert.match(text, /Subject: Billing question/);
  assert.match(text, /Hi team,\n\nHow do I upgrade\?/);
  assert.match(html, /Hi team,<br><br>How do I upgrade\?/);
});

test("contact team template includes sender details and escapes HTML", () => {
  const { html, text } = buildContactTeamTemplate("<script>alert(1)</script>", "jane@example.com", "Hi <b>there</b>", "1 < 2 & 3 > 2");

  assert.ok(!html.includes("<script>"));
  assert.match(html, /1 &lt; 2 &amp; 3 &gt; 2/);
  assert.match(text, /Name: <script>alert\(1\)<\/script>/);
  assert.match(text, /Email: jane@example\.com/);
  assert.match(text, /Subject: Hi <b>there<\/b>/);
});
