import { describe, expect, it } from "vite-plus/test";

import { proxySignInStep } from "./proxySignIn";

describe("proxySignInStep", () => {
  it("returns only after the page left for the identity provider", () => {
    const origin = "https://t3.example.com";
    expect(proxySignInStep(origin, false, "https://t3.example.com/")).toBe("load");
    expect(proxySignInStep(origin, false, "https://idp.example.com/oauth2/auth?x=1")).toBe("left");
    expect(proxySignInStep(origin, true, "about:blank")).toBe("load");
    expect(proxySignInStep(origin, true, "https://t3.example.com/?nb_session_code=abc")).toBe(
      "returned",
    );
    expect(
      proxySignInStep(origin, true, "https://t3.example.com/cdn-cgi/access/authorized?token=x"),
    ).toBe("returned");
  });
});
