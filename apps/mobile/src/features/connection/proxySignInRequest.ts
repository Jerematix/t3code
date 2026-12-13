import { Atom } from "effect/reactivity";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";

export interface ProxySignInRequest {
  readonly signInUrl: string;
  readonly finish: (signedIn: boolean) => void;
}

export const proxySignInRequestAtom = Atom.make<ProxySignInRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:proxy-sign-in-request"),
);

/**
 * Opens the sign-in page of the proxy in front of an environment and resolves once the app's own
 * requests (not just the page) get through, or with false when the user closes it.
 */
export function requestProxySignIn(signInUrl: string): Promise<boolean> {
  appAtomRegistry.get(proxySignInRequestAtom)?.finish(false);
  return new Promise((resolve) => {
    const request: ProxySignInRequest = {
      signInUrl,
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
