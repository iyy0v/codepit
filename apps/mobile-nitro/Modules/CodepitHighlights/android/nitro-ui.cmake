set(CodepitH_LEXER "${CMAKE_CURRENT_LIST_DIR}/../lexer")

add_library(CodepitHighlightsLexer STATIC
  "${CodepitH_LEXER}/codepit_highlights.c"
  "${CodepitH_LEXER}/Vendor/highlights/highlights.c"
  "${CodepitH_LEXER}/Vendor/wasm2c/wasm-rt-impl.c"
  "${CodepitH_LEXER}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

set_target_properties(CodepitHighlightsLexer PROPERTIES
  C_STANDARD 99
  C_EXTENSIONS ON
)

target_include_directories(CodepitHighlightsLexer
  PUBLIC "${CodepitH_LEXER}/include"
  PRIVATE
    "${CodepitH_LEXER}"
    "${CodepitH_LEXER}/Vendor"
    "${CodepitH_LEXER}/Vendor/highlights"
    "${CodepitH_LEXER}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal handlers competing with ART.
target_compile_definitions(CodepitHighlightsLexer PRIVATE
  WASM_RT_USE_MMAP=0
  WASM_RT_MEMCHECK_BOUNDS_CHECK=1
  WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# Generated lexers are several times slower unoptimized, so Debug builds use -O2 too.
target_compile_options(CodepitHighlightsLexer PRIVATE -O2)

target_link_libraries(CodepitHighlights CodepitHighlightsLexer)
