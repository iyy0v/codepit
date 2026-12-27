import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Base64Url from "effect/encoding/Base64Url";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { RelayCodepitChatLink } from "@codepit/contracts/relay";

import * as IdentityProvider from "../auth/IdentityProvider.ts";
import * as RelayConfiguration from "../Config.ts";

const LINK_TOKEN_TTL_SECONDS = 10 * 60;
const CodepitCHAT_REQUEST_TIMEOUT = "5 seconds";

const decodeLinkResponse = Schema.decodeUnknownEffect(
  Schema.Struct({ link: Schema.NullOr(RelayCodepitChatLink) }),
);

export class CodepitChatNotConfigured extends Schema.TaggedError<CodepitChatNotConfigured>()(
  "CodepitChatNotConfigured",
  {},
) {
  override get message(): string {
    return "Codepit Chat linking is not configured on this relay";
  }
}

export class ClerkUserLookupFailed extends Schema.TaggedError<ClerkUserLookupFailed>()(
  "ClerkUserLookupFailed",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read the Clerk user's primary email";
  }
}

export class CodepitChatRequestFailed extends Schema.TaggedError<CodepitChatRequestFailed>()(
  "CodepitChatRequestFailed",
  {
    operation: Schema.Literals(["get-link", "unlink"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Codepit Chat '${this.operation}' request failed`;
  }
}

/**
 * Bridge to Codepit Chat. Codepit Chat owns the account link; the relay
 * signs link requests and asks Codepit Chat for the linked account's plan.
 */
export class CodepitChatAccounts extends Context.Service<
  CodepitChatAccounts,
  {
    readonly available: boolean;
    readonly createLinkUrl: (input: {
      readonly userId: string;
    }) => Effect.Effect<string, CodepitChatNotConfigured | ClerkUserLookupFailed>;
    readonly getLink: (input: {
      readonly userId: string;
    }) => Effect.Effect<
      RelayCodepitChatLink | null,
      CodepitChatNotConfigured | CodepitChatRequestFailed
    >;
    readonly unlink: (input: {
      readonly userId: string;
    }) => Effect.Effect<void, CodepitChatNotConfigured | CodepitChatRequestFailed>;
  }
>()("codepit-relay/codepitchat/CodepitChatAccounts") {}

/** Token format shared with Codepit Chat: `<base64url JSON payload>.<base64url HMAC-SHA256>`. */
export const signLinkToken = (
  secret: string,
  payload: { readonly sub: string; readonly email: string; readonly exp: number },
) => {
  const encoded = Base64Url.encode(JSON.stringify({ v: 1, ...payload }));
  const signature = hmac(
    sha256,
    new TextEncoder().encode(secret),
    new TextEncoder().encode(encoded),
  );
  return `${encoded}.${Base64Url.encode(signature)}`;
};

export const make = Effect.gen(function* () {
  const config = yield* RelayConfiguration.RelayConfiguration;
  const identityProvider = yield* IdentityProvider.IdentityProvider;
  const client = yield* HttpClient.HttpClient;
  const settings = config.codepitChat;

  const requireSettings = settings
    ? Effect.succeed(settings)
    : Effect.fail(new CodepitChatNotConfigured());

  // The timeout covers the body read so a stalled response still fails fast.
  const post = Effect.fn("relay.codepitchat.post")(function* (
    operation: CodepitChatRequestFailed["operation"],
    path: string,
    userId: string,
  ) {
    const { baseUrl, linkSecret } = yield* requireSettings;
    return yield* HttpClientRequest.post(new URL(path, baseUrl).toString()).pipe(
      HttpClientRequest.bearerToken(Redacted.value(linkSecret)),
      HttpClientRequest.bodyJsonUnsafe({ clerkUserId: userId }),
      client.execute,
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.timeout(CodepitCHAT_REQUEST_TIMEOUT),
      Effect.mapError((cause) => new CodepitChatRequestFailed({ operation, cause })),
    );
  });

  const lookupClerkPrimaryEmail = Effect.fn("relay.codepitchat.lookup_clerk_primary_email")(
    function* (userId: string) {
      return yield* identityProvider.getUserEmails(userId).pipe(
        Effect.flatMap(({ primaryEmail }) =>
          primaryEmail
            ? Effect.succeed(primaryEmail)
            : Effect.fail(
                new ClerkUserLookupFailed({
                  cause: new Error("Clerk user has no primary email address."),
                }),
              ),
        ),
        Effect.mapError((error) =>
          error._tag === "ClerkUserLookupFailed"
            ? error
            : new ClerkUserLookupFailed({ cause: error.cause }),
        ),
        Effect.timeoutOrElse({
          duration: CodepitCHAT_REQUEST_TIMEOUT,
          orElse: () => Effect.fail(new ClerkUserLookupFailed({ cause: "timed out" })),
        }),
      );
    },
  );

  return CodepitChatAccounts.of({
    available: settings !== undefined,
    createLinkUrl: Effect.fn("relay.codepitchat.create_link_url")(function* (input) {
      const { baseUrl, linkSecret } = yield* requireSettings;
      const email = yield* lookupClerkPrimaryEmail(input.userId);
      const now = yield* DateTime.now;
      const token = signLinkToken(Redacted.value(linkSecret), {
        sub: input.userId,
        email,
        exp: Math.floor(now.epochMilliseconds / 1_000) + LINK_TOKEN_TTL_SECONDS,
      });
      const url = new URL("/link/codepit", baseUrl);
      url.searchParams.set("token", token);
      return url.toString();
    }),
    getLink: Effect.fn("relay.codepitchat.get_link")(function* (input) {
      const body = yield* post("get-link", "/api/codepit/link", input.userId);
      const decoded = yield* decodeLinkResponse(body).pipe(
        Effect.mapError((cause) => new CodepitChatRequestFailed({ operation: "get-link", cause })),
      );
      return decoded.link;
    }),
    unlink: Effect.fn("relay.codepitchat.unlink")(function* (input) {
      yield* post("unlink", "/api/codepit/unlink", input.userId);
    }),
  });
});

export const layer = Layer.effect(CodepitChatAccounts, make);
