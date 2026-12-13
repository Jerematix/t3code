import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { WebView } from "react-native-webview";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { createSilentSignInSession, replayReturnLink } from "./proxySignIn";
import {
  attemptSilentProxySignIn,
  type SilentProxySignIn,
  silentProxySignInAtom,
} from "./proxySignInRequest";

/** Environments a sign-in proxy refused, one `environmentId signInUrl` per line. */
const proxySignInsNeededAtom = Atom.make((get) =>
  [...get(environmentCatalog.catalogValueAtom).entries.keys()]
    .flatMap((environmentId) => {
      const signInUrl = get(environmentPresentations.presentationAtom(environmentId))?.connection
        .signInUrl;
      return signInUrl === undefined ? [] : [`${environmentId} ${signInUrl}`];
    })
    .join("\n"),
).pipe(Atom.withLabel("mobile:proxy-sign-ins-needed"));

function signInSilently(needed: string) {
  if (needed === "" || AppState.currentState !== "active") return;
  for (const line of needed.split("\n")) {
    const [environmentId, signInUrl] = line.split(" ") as [EnvironmentId, string];
    void attemptSilentProxySignIn(signInUrl).then((outcome) => {
      if (outcome?._tag !== "signed-in") return;
      void runAtomCommand(appAtomRegistry, environmentCatalog.retryNow, environmentId, {
        reportFailure: false,
      });
    });
  }
}

/**
 * Keeps environments behind a sign-in proxy connected without asking: when one needs the proxy's
 * sign-in while the app is open, the page runs here, unseen. When that does not get through, the
 * environment keeps its "Sign in again" button; nothing opens on its own.
 */
export function SilentProxySignInHost() {
  const needed = useAtomValue(proxySignInsNeededAtom);
  const request = useAtomValue(silentProxySignInAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an expired proxy session is noticed by the connection supervisor, outside React
  useEffect(() => {
    signInSilently(needed);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") signInSilently(needed);
    });
    return () => subscription.remove();
  }, [needed]);
  return request ? <SilentSignIn key={request.signInUrl} request={request} /> : null;
}

function SilentSignIn({ request }: { readonly request: SilentProxySignIn }) {
  const [session] = useState(() =>
    createSilentSignInSession({
      signInUrl: request.signInUrl,
      replay: (returnUrl) => replayReturnLink(request.signInUrl, returnUrl),
      finish: request.finish,
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounds how long a hidden page may keep the identity provider busy
  useEffect(() => session.start(), [session]);

  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, opacity: 0 }}
    >
      <WebView
        source={{ uri: request.signInUrl }}
        originWhitelist={["http://*", "https://*"]}
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={session.onNavigation}
        onLoadEnd={session.onLoadEnd}
      />
    </View>
  );
}
