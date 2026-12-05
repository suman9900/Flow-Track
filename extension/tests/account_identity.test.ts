import assert from "node:assert/strict";
import test from "node:test";

import {
  formatGoogleAccountLabel,
  parseGoogleAccountIdentity,
} from "../src/content/account_identity.js";

test("parses both the profile name and email from a Google account label", () => {
  const identity = parseGoogleAccountIdentity([
    "Google Account: Priya Mehta (priya.mehta@gmail.com)",
  ]);

  assert.deepEqual(identity, {
    profileName: "Priya Mehta",
    email: "priya.mehta@gmail.com",
  });
  assert.equal(
    formatGoogleAccountLabel(identity),
    "Priya Mehta (priya.mehta@gmail.com)",
  );
});

test("keeps an email when the visible account control has no profile name", () => {
  const identity = parseGoogleAccountIdentity(["Google Account: priya.mehta@gmail.com"]);

  assert.deepEqual(identity, {
    profileName: null,
    email: "priya.mehta@gmail.com",
  });
  assert.equal(formatGoogleAccountLabel(identity), "priya.mehta@gmail.com");
});

test("does not mistake generic account-control labels for an identity", () => {
  const identity = parseGoogleAccountIdentity(["Google Account", "Profile picture"]);

  assert.equal(identity, null);
  assert.equal(formatGoogleAccountLabel(identity), "Google account not detected");
});
