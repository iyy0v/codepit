import { Android, iOS, type HybridObject } from "nitro-core";

export * from "#nitro/CodepitHighlights";

/** apps/mobile's @pierre/highlights lexer (modules/codepit-highlights), compiled to C with wasm2c. */
@iOS({
  language: "c++",
  implementation: {
    include: '"HybridCodepitHighlights.hpp"',
    className: "HybridCodepitHighlights",
  },
})
@Android({
  language: "c++",
  implementation: {
    include: '"HybridCodepitHighlights.hpp"',
    className: "HybridCodepitHighlights",
  },
})
export declare class CodepitHighlights extends HybridObject {
  public constructor();

  /**
   * Lexes `source` with @pierre/highlights language `language`. Returns
   * `(endUtf16, tokenId)` uint32 pairs, where token ID 0xffffffff ends a line,
   * or undefined when the lexer could not run.
   */
  tokenize(source: string, language: number): ArrayBuffer | undefined;
}
