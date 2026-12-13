import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { requestProxySignIn } from "./proxySignInRequest";

export function useRetryEnvironment() {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const retryNow = useAtomCommand(environmentCatalog.retryNow, "environment retry");
  const setEnabled = useAtomCommand(environmentCatalog.setEnabled, "environment toggle");

  return async (environmentId: EnvironmentId) => {
    // A retry does nothing while the environment is switched off.
    if (catalog.entries.get(environmentId)?.enabled === false) {
      return setEnabled({ environmentId, enabled: true });
    }
    // A sign-in proxy keeps refusing until its page is signed in to again.
    const signInUrl = appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))
      ?.connection.signInUrl;
    if (signInUrl !== undefined && !(await requestProxySignIn(signInUrl))) return;
    return retryNow(environmentId);
  };
}
