import { makeSecretProviderDefinitionRegistry } from "@codepit/secret-provider-core/shared/definition";
import * as OnePassword from "@codepit/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
