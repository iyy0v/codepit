import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(codepitHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(codepitHome)) {
    return Option.none();
  }
  const trimmed = codepitHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly codepitHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.codepitHome), () =>
    // Codepit: Codepit keeps its own home, so it never shares Codepit's database.
    input.joinPath(input.homeDirectory, ".codepit"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly codepitHome: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.codepitHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
