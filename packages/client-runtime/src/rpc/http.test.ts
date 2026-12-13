import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { makeEnvironmentHttpApiGroupClient, makeEnvironmentHttpApiUrlBuilder } from "./http.ts";

const recordingClient = (requested: Array<string>) =>
  HttpClient.make((request, url) => {
    requested.push(url.toString());
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 503 })));
  });

const metadataClient = (httpClient: HttpClient.HttpClient, httpBaseUrl: string) =>
  makeEnvironmentHttpApiGroupClient(httpBaseUrl, "metadata").pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  );

describe("environment HTTP API clients", () => {
  it.effect("are reused per HTTP client and origin, and send through their own", () =>
    Effect.gen(function* () {
      const toFirst: Array<string> = [];
      const toSecond: Array<string> = [];
      const first = recordingClient(toFirst);
      const second = recordingClient(toSecond);

      const client = yield* metadataClient(first, "https://a.test/some/path");
      expect(yield* metadataClient(first, "https://a.test/")).toBe(client);

      yield* Effect.ignore((yield* metadataClient(first, "https://b.test/")).descriptor());
      yield* Effect.ignore((yield* metadataClient(second, "https://a.test/")).descriptor());
      expect(toFirst).toEqual(["https://b.test/.well-known/t3/environment"]);
      expect(toSecond).toEqual(["https://a.test/.well-known/t3/environment"]);

      expect(makeEnvironmentHttpApiUrlBuilder("https://a.test/x")).toBe(
        makeEnvironmentHttpApiUrlBuilder("https://a.test/"),
      );
      expect(makeEnvironmentHttpApiUrlBuilder("https://b.test/").metadata.descriptor()).toBe(
        "https://b.test/.well-known/t3/environment",
      );
    }),
  );
});

const answeringClient = (answer: {
  readonly status: number;
  readonly contentType: string;
  /** Where fetch ended up after following redirects. */
  readonly url?: string;
}) =>
  HttpClient.make((request) => {
    const response = new Response("<html></html>", {
      status: answer.status,
      headers: { "content-type": answer.contentType },
    });
    if (answer.url !== undefined) Object.defineProperty(response, "url", { value: answer.url });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });

describe("sign-in proxies", () => {
  it.effect.each([
    {
      name: "redirect to an identity provider",
      answer: { status: 200, contentType: "text/html", url: "https://idp.test/oauth2/auth" },
      signIn: true,
    },
    { name: "401 sign-in page", answer: { status: 401, contentType: "text/html" }, signIn: true },
    {
      name: "same-origin login page",
      answer: { status: 200, contentType: "text/html", url: "https://env.test/login" },
      signIn: true,
    },
    {
      name: "JSON after an http to https redirect",
      answer: {
        status: 200,
        contentType: "application/json",
        url: "https://env.test/.well-known/t3/environment",
      },
      signIn: false,
    },
    {
      name: "HTML at the requested path",
      answer: { status: 200, contentType: "text/html" },
      signIn: false,
    },
  ])("$name", ({ answer, signIn }) =>
    Effect.gen(function* () {
      const error = yield* fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: "https://env.test/",
      }).pipe(Effect.provideService(HttpClient.HttpClient, answeringClient(answer)), Effect.flip);
      expect(error._tag === "RemoteEnvironmentSignInRequiredError").toBe(signIn);
      if (error._tag === "RemoteEnvironmentSignInRequiredError") {
        expect(error.signInUrl).toBe("https://env.test");
      }
    }),
  );
});
