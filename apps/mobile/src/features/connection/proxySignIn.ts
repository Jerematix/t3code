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
