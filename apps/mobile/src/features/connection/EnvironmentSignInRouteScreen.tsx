import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { LoadingStrip } from "../../components/ui/LoadingStrip";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { replayReturnLink, watchReturnLink } from "./proxySignIn";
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

type SignInStatus =
  | { readonly _tag: "signing-in" }
  | { readonly _tag: "checking" }
  | { readonly _tag: "refused"; readonly status: number }
  | { readonly _tag: "failed" };

function EnvironmentSignIn({ request }: { readonly request: ProxySignInRequest }) {
  const gt = useGT();
  const url = new URL(request.signInUrl);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<SignInStatus>(
    request.refusedStatus === undefined
      ? { _tag: "signing-in" }
      : { _tag: "refused", status: request.refusedStatus },
  );
  const [loadProgress, setLoadProgress] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closing the sheet any way, including a swipe, answers the waiting request
  useEffect(() => () => request.finish(false), [request]);

  const finishSignIn = async (returnUrl: string) => {
    setStatus({ _tag: "checking" });
    const outcome = await replayReturnLink(request.signInUrl, returnUrl);
    if (outcome._tag === "signed-in") {
      request.finish(true);
      return;
    }
    setStatus(outcome);
  };
  // A new watcher per Retry: each allows one replay.
  const [onNavigation, setOnNavigation] = useState(() =>
    watchReturnLink(url.origin, (returnUrl) => void finishSignIn(returnUrl)),
  );

  const retry = () => {
    setOnNavigation(() => watchReturnLink(url.origin, (returnUrl) => void finishSignIn(returnUrl)));
    setStatus({ _tag: "signing-in" });
    setAttempt((value) => value + 1);
  };

  const stopped = status._tag === "refused" || status._tag === "failed";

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
          stopped
            ? "px-5 py-3 text-sm text-danger-foreground"
            : "px-5 py-3 text-sm text-foreground-muted"
        }
      >
        {status._tag === "refused"
          ? gt`The sign-in page let you in, but the server refused access (${{ status: status.status }}). Your account may not be allowed for this environment.`
          : status._tag === "failed"
            ? gt`Signing in did not let T3 Code through to ${{ host: url.host }}. Try again.`
            : gt`${{ host: url.host }} is behind a sign-in page. Sign in to connect.`}
      </Text>
      {stopped ? (
        <View className="gap-2 px-5 pt-2">
          <Button label={gt`Retry`} tone="primary" fullWidth onPress={retry} />
          <Button
            label={gt`Close`}
            tone="secondary"
            fullWidth
            onPress={() => request.finish(false)}
          />
        </View>
      ) : status._tag === "checking" ? (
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
            onShouldStartLoadWithRequest={onNavigation}
            onLoadProgress={(event) => setLoadProgress(event.nativeEvent.progress)}
            onLoadEnd={() => setLoadProgress(0)}
            style={{ flex: 1, backgroundColor: "transparent" }}
          />
        </View>
      )}
    </View>
  );
}
