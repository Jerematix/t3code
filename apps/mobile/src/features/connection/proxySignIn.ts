export type ProxySignInStep = "load" | "left" | "returned";

/**
 * Where a sign-in page navigation is headed. A sign-in proxy sends the browser to its identity
 * provider on another origin, and the provider sends it back to the environment with a one-time
 * code (`?nb_session_code=` for NetBird, `/cdn-cgi/access/authorized` for Cloudflare Access).
 * That first navigation back is `returned`.
 */
export function proxySignInStep(
  environmentOrigin: string,
  leftEnvironment: boolean,
  url: string,
): ProxySignInStep {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return "load";
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return "load";
  if (target.origin !== environmentOrigin) return "left";
  return leftEnvironment ? "returned" : "load";
}

export type ProxySignInOutcome =
  | { readonly _tag: "signed-in" }
  | { readonly _tag: "refused"; readonly status: number }
  | { readonly _tag: "failed" };

/**
 * What one replay of the proxy's return link achieved. A proxy that signs the user in but denies
 * them the service (NetBird access groups, Cloudflare Access policies) answers 401/403; signing in
 * again cannot fix that, and the identity provider would bounce straight back, so it must stop.
 */
export function proxySignInOutcome(input: {
  /** The final status of the replayed return link, or null when it did not answer. */
  readonly replayStatus: number | null;
  readonly answersAsEnvironment: boolean;
}): ProxySignInOutcome {
  if (input.answersAsEnvironment) return { _tag: "signed-in" };
  if (input.replayStatus === 401 || input.replayStatus === 403) {
    return { _tag: "refused", status: input.replayStatus };
  }
  return { _tag: "failed" };
}

export interface ReturnLinkNavigation {
  readonly url: string;
  readonly isTopFrame?: boolean;
}

/**
 * A WebView's `onShouldStartLoadWithRequest` for a sign-in page: it lets the page through to the
 * identity provider and back, cancels the first navigation back to the environment, and hands its
 * URL to `onReturn` once. A proxy that keeps refusing would otherwise bounce through a still
 * signed-in identity provider forever, so later returns are cancelled without a replay.
 */
export function watchReturnLink(
  environmentOrigin: string,
  onReturn: (returnUrl: string) => void,
): (navigation: ReturnLinkNavigation) => boolean {
  let leftEnvironment = false;
  let replayed = false;
  return (navigation) => {
    if (navigation.isTopFrame === false) return true;
    const step = proxySignInStep(environmentOrigin, leftEnvironment, navigation.url);
    if (step === "left") leftEnvironment = true;
    if (step !== "returned") return true;
    if (!replayed) {
      replayed = true;
      onReturn(navigation.url);
    }
    return false;
  };
}

/**
 * Replays the proxy's return link natively. The page's cookies stay in the WebView's own store,
 * which the app's requests and sockets do not read; the replay lets the proxy set its session
 * cookie where they do.
 */
export async function replayReturnLink(
  signInUrl: string,
  returnUrl: string,
): Promise<ProxySignInOutcome> {
  let replayStatus: number | null = null;
  try {
    replayStatus = (await fetch(returnUrl, { credentials: "include" })).status;
  } catch {}
  return proxySignInOutcome({
    replayStatus,
    answersAsEnvironment: await answersAsEnvironment(signInUrl),
  });
}

/** How long a silent sign-in waits for the identity provider to send the page back. */
const SILENT_SIGN_IN_TIMEOUT_MS = 10_000;
/** A page that stops on a sign-in form this long needs the user. */
const SILENT_SIGN_IN_SETTLE_MS = 3_000;
const SILENT_SIGN_IN_BACKOFF_MS = 5 * 60_000;

/**
 * Whether a silent sign-in may run for an environment now. One attempt per five minutes keeps a
 * proxy or identity provider that never lets the page back from being hit in a loop.
 */
export function silentSignInDue(lastAttemptAtMs: number | undefined, nowMs: number): boolean {
  return lastAttemptAtMs === undefined || nowMs - lastAttemptAtMs >= SILENT_SIGN_IN_BACKOFF_MS;
}

export interface SilentSignInSession {
  readonly onNavigation: (navigation: ReturnLinkNavigation) => boolean;
  readonly onLoadEnd: () => void;
  /** Starts the time limit; the returned function ends the session as failed if still running. */
  readonly start: () => () => void;
}

/**
 * Drives a hidden sign-in page to one outcome: signed in or refused after the one replay, or
 * failed when the page settles on a form the user would have to fill, or runs out of time.
 */
export function createSilentSignInSession(input: {
  readonly signInUrl: string;
  readonly replay: (returnUrl: string) => Promise<ProxySignInOutcome>;
  readonly finish: (outcome: ProxySignInOutcome) => void;
}): SilentSignInSession {
  let done = false;
  let returned = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const finish = (outcome: ProxySignInOutcome) => {
    if (done) return;
    done = true;
    clearTimeout(settleTimer);
    input.finish(outcome);
  };
  const watch = watchReturnLink(new URL(input.signInUrl).origin, (returnUrl) => {
    returned = true;
    void input.replay(returnUrl).then(finish, () => finish({ _tag: "failed" }));
  });
  return {
    onNavigation: (navigation) => {
      clearTimeout(settleTimer);
      return watch(navigation);
    },
    onLoadEnd: () => {
      if (returned || done) return;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => finish({ _tag: "failed" }), SILENT_SIGN_IN_SETTLE_MS);
    },
    start: () => {
      const timeout = setTimeout(() => finish({ _tag: "failed" }), SILENT_SIGN_IN_TIMEOUT_MS);
      return () => {
        clearTimeout(timeout);
        finish({ _tag: "failed" });
      };
    },
  };
}

/** The address a failed connection attempt asks to sign in at, if a sign-in proxy refused it. */
export function proxySignInUrl(error: unknown): string | null {
  return typeof error === "object" &&
    error !== null &&
    "signInUrl" in error &&
    typeof error.signInUrl === "string"
    ? error.signInUrl
    : null;
}

/** The environment's own descriptor, which only answers through the proxy once signed in. */
export async function answersAsEnvironment(signInUrl: string): Promise<boolean> {
  try {
    const response = await fetch(new URL("/.well-known/t3/environment", signInUrl).toString(), {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return (
      typeof body === "object" &&
      body !== null &&
      "environmentId" in body &&
      typeof body.environmentId === "string"
    );
  } catch {
    return false;
  }
}
