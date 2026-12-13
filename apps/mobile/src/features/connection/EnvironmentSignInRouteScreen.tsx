import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { LoadingStrip } from "../../components/ui/LoadingStrip";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { answersAsEnvironment, proxySignInStep } from "./proxySignIn";
import { proxySignInRequestAtom, type ProxySignInRequest } from "./proxySignInRequest";

export function EnvironmentSignInRouteScreen() {
  const request = useAtomValue(proxySignInRequestAtom);
  const navigation = useNavigation();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link or a settled request leaves this route with nothing to sign in to
  useEffect(() => {
    if (request === null && navigation.canGoBack()) navigation.goBack();
  }, [navigation, request]);
  return request ? <EnvironmentSignIn key={request.signInUrl} request={request} /> : null;
}

function EnvironmentSignIn({ request }: { readonly request: ProxySignInRequest }) {
  const gt = useGT();
  const url = new URL(request.signInUrl);
  const leftEnvironment = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"signing-in" | "checking" | "failed">("signing-in");
  const [loadProgress, setLoadProgress] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closing the sheet any way, including a swipe, answers the waiting request
  useEffect(() => () => request.finish(false), [request]);

  // The page's cookies stay in the WebView's own store, which the app's requests and sockets do
  // not read. Replaying the proxy's return link natively lets it set its cookie where they do.
  const finishSignIn = async (returnUrl: string) => {
    setStatus("checking");
    try {
      await fetch(returnUrl, { credentials: "include" });
    } catch {}
    if (await answersAsEnvironment(request.signInUrl)) {
      request.finish(true);
      return;
    }
    leftEnvironment.current = false;
    setStatus("failed");
    setAttempt((value) => value + 1);
  };

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        presentation="inline"
        title={gt`Sign in`}
        subtitle={url.host}
        accessibilityLabel={gt`Cancel sign-in`}
        onCancel={() => request.finish(false)}
      />
      <Text
        accessibilityLiveRegion="polite"
        className={
          status === "failed"
            ? "px-5 py-3 text-sm text-danger-foreground"
            : "px-5 py-3 text-sm text-foreground-muted"
        }
      >
        {status === "failed"
          ? gt`Signing in did not let T3 Code through to ${{ host: url.host }}. Try again.`
          : gt`${{ host: url.host }} is behind a sign-in page. Sign in to connect.`}
      </Text>
      {status === "checking" ? (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator />
        </View>
      ) : (
        <View className="relative flex-1">
          {loadProgress > 0 && loadProgress < 1 ? <LoadingStrip progress={loadProgress} /> : null}
          <WebView
            key={attempt}
            source={{ uri: request.signInUrl }}
            originWhitelist={["http://*", "https://*"]}
            setSupportMultipleWindows={false}
            onShouldStartLoadWithRequest={(event) => {
              if (event.isTopFrame === false) return true;
              const step = proxySignInStep(url.origin, leftEnvironment.current, event.url);
              if (step === "left") leftEnvironment.current = true;
              if (step !== "returned") return true;
              void finishSignIn(event.url);
              return false;
            }}
            onLoadProgress={(event) => setLoadProgress(event.nativeEvent.progress)}
            onLoadEnd={() => setLoadProgress(0)}
            style={{ flex: 1, backgroundColor: "transparent" }}
          />
        </View>
      )}
    </View>
  );
}
