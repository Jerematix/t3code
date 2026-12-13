import { Atom } from "effect/reactivity";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { type ProxySignInOutcome, silentSignInDue } from "./proxySignIn";

export interface ProxySignInRequest {
  readonly signInUrl: string;
  /** The status of a silent attempt the proxy already refused, shown instead of the page. */
  readonly refusedStatus?: number;
  readonly finish: (signedIn: boolean) => void;
}

export const proxySignInRequestAtom = Atom.make<ProxySignInRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:proxy-sign-in-request"),
);

export interface SilentProxySignIn {
  readonly signInUrl: string;
  readonly finish: (outcome: ProxySignInOutcome) => void;
}

/** The sign-in a hidden WebView is running, if any. */
export const silentProxySignInAtom = Atom.make<SilentProxySignIn | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:silent-proxy-sign-in"),
);

const lastSilentAttemptAt = new Map<string, number>();
const silentAttempts = new Map<string, Promise<ProxySignInOutcome | null>>();

/**
 * Runs the sign-in page in a hidden WebView. The proxy's session is short (NetBird: 24 hours),
 * but the identity provider's is not, and the WebView keeps its cookies; while that session lasts
 * the page bounces straight back and no one sees it. Null when skipped for the backoff.
 */
export function attemptSilentProxySignIn(signInUrl: string): Promise<ProxySignInOutcome | null> {
  const origin = new URL(signInUrl).origin;
  const running = silentAttempts.get(origin);
  if (running !== undefined) return running;
  const now = Date.now();
  if (!silentSignInDue(lastSilentAttemptAt.get(origin), now)) return Promise.resolve(null);
  lastSilentAttemptAt.set(origin, now);
  const attempt = new Promise<ProxySignInOutcome>((resolve) => {
    const request: SilentProxySignIn = {
      signInUrl,
      finish: (outcome) => {
        if (appAtomRegistry.get(silentProxySignInAtom) === request) {
          appAtomRegistry.set(silentProxySignInAtom, null);
        }
        resolve(outcome);
      },
    };
    appAtomRegistry.get(silentProxySignInAtom)?.finish({ _tag: "failed" });
    appAtomRegistry.set(silentProxySignInAtom, request);
  }).finally(() => silentAttempts.delete(origin));
  silentAttempts.set(origin, attempt);
  return attempt;
}

/**
 * Signs in to the proxy in front of an environment: silently when the identity provider still
 * knows the user, otherwise on a sheet the user signs in on. Resolves once the app's own requests
 * (not just the page) get through, or with false when the user closes the sheet.
 */
export async function requestProxySignIn(signInUrl: string): Promise<boolean> {
  const silent = await attemptSilentProxySignIn(signInUrl);
  if (silent?._tag === "signed-in") return true;
  appAtomRegistry.get(proxySignInRequestAtom)?.finish(false);
  return new Promise((resolve) => {
    const request: ProxySignInRequest = {
      signInUrl,
      ...(silent?._tag === "refused" ? { refusedStatus: silent.status } : {}),
      finish: (signedIn) => {
        if (appAtomRegistry.get(proxySignInRequestAtom) === request) {
          appAtomRegistry.set(proxySignInRequestAtom, null);
        }
        resolve(signedIn);
      },
    };
    appAtomRegistry.set(proxySignInRequestAtom, request);
    // A route, not a Modal: it has to show above the sheet that asked for it.
    whenRootNavigationReady(() => rootNavigationRef.navigate("EnvironmentSignIn"));
  });
}
