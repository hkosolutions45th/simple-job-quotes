import { test } from "node:test";
import assert from "node:assert/strict";
import { PRIVACY_POLICY_URL, TERMS_OF_USE_URL } from "./legal-links";

test("Privacy Policy uses the InstaQuote subdomain and privacy path", () => {
  assert.equal(PRIVACY_POLICY_URL, "https://instaquote.hkosolutions.ca/privacy");
});

test("Terms of Use uses Apple's standard licensed application EULA", () => {
  assert.equal(TERMS_OF_USE_URL, "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/");
});