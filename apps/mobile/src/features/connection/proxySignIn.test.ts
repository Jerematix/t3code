import { describe, expect, it, vi } from "vite-plus/test";

import {
  createSilentSignInSession,
  type ProxySignInOutcome,
  proxySignInOutcome,
  proxySignInStep,
  silentSignInDue,
  watchReturnLink,
} from "./proxySignIn";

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

  it("stops when the proxy refuses the signed-in user", () => {
    expect(proxySignInOutcome({ replayStatus: 403, answersAsEnvironment: false })).toEqual({
      _tag: "refused",
      status: 403,
    });
    expect(proxySignInOutcome({ replayStatus: 401, answersAsEnvironment: false })._tag).toBe(
      "refused",
    );
    expect(proxySignInOutcome({ replayStatus: 200, answersAsEnvironment: false })._tag).toBe(
      "failed",
    );
    expect(proxySignInOutcome({ replayStatus: null, answersAsEnvironment: true })._tag).toBe(
      "signed-in",
    );
  });

  it("replays the return link once, however often the identity provider bounces back", () => {
    const replays: string[] = [];
    const onNavigation = watchReturnLink("https://t3.example.com", (url) => replays.push(url));
    expect(onNavigation({ url: "https://t3.example.com/" })).toBe(true);
    expect(onNavigation({ url: "https://idp.example.com/auth" })).toBe(true);
    expect(onNavigation({ url: "https://t3.example.com/?nb_session_code=a" })).toBe(false);
    expect(onNavigation({ url: "https://idp.example.com/auth" })).toBe(true);
    expect(onNavigation({ url: "https://t3.example.com/?nb_session_code=b" })).toBe(false);
    expect(replays).toEqual(["https://t3.example.com/?nb_session_code=a"]);
  });

  it("allows one silent sign-in per environment every five minutes", () => {
    expect(silentSignInDue(undefined, 0)).toBe(true);
    expect(silentSignInDue(0, 4 * 60_000)).toBe(false);
    expect(silentSignInDue(0, 5 * 60_000)).toBe(true);
  });

  it("gives up a silent sign-in that stops on a sign-in form or runs out of time", async () => {
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers();
    const outcomes: ProxySignInOutcome[] = [];
    const replay = vi.fn(async () => ({ _tag: "signed-in" }) as const);
    const start = () => {
      const session = createSilentSignInSession({
        signInUrl: "https://t3.example.com",
        replay,
        finish: (outcome) => outcomes.push(outcome),
      });
      session.start();
      return session;
    };

    const form = start();
    form.onNavigation({ url: "https://t3.example.com/" });
    form.onNavigation({ url: "https://idp.example.com/login" });
    form.onLoadEnd();
    vi.advanceTimersByTime(3_000);
    expect(outcomes).toEqual([{ _tag: "failed" }]);

    const bounced = start();
    bounced.onNavigation({ url: "https://idp.example.com/login" });
    bounced.onLoadEnd();
    bounced.onNavigation({ url: "https://t3.example.com/?nb_session_code=a" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(outcomes).toEqual([{ _tag: "failed" }, { _tag: "signed-in" }]);
    expect(replay).toHaveBeenCalledOnce();

    start();
    vi.advanceTimersByTime(10_000);
    expect(outcomes.at(-1)).toEqual({ _tag: "failed" });
    expect(outcomes).toHaveLength(3);
  });
});
