import { DpopProof, ManagedRelay } from "@codepit/client-runtime/relay";
import { RelayMobileClientId } from "@codepit/contracts/relay";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { RELAY_URL } from "../cloud/config.ts";
import { makeLoadOrCreateProofKey } from "../cloud/dpop.ts";
import { codepitPlatform } from "../platform/native.ts";

// The Keychain-backed key reports as "expo-secure-store", the only native store the contract names.
const layerDpopSigner = DpopProof.layerSigner({
  keyStore: "expo-secure-store",
  loadOrCreateKey: Effect.suspend(() => makeLoadOrCreateProofKey(codepitPlatform())),
});

export const layer = ManagedRelay.layer({
  relayUrl: RELAY_URL,
  clientId: RelayMobileClientId,
}).pipe(Layer.provideMerge(layerDpopSigner));
