cmake_minimum_required(VERSION 3.22.1)

project(codepithighlights LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CODEPIT_HIGHLIGHTS_ROOT "${CMAKE_SOURCE_DIR}/..")

add_library(
  codepithighlights SHARED
  src/main/cpp/cpp-adapter.cpp
  "${CODEPIT_HIGHLIGHTS_ROOT}/cpp/HybridCodepitHighlights.cpp"
  "${CODEPIT_HIGHLIGHTS_ROOT}/cpp/Utf16ToUtf8.cpp"
  "${CODEPIT_HIGHLIGHTS_ROOT}/cpp/codepit_highlights.c"
  "${CODEPIT_HIGHLIGHTS_ROOT}/Vendor/highlights/highlights.c"
  "${CODEPIT_HIGHLIGHTS_ROOT}/Vendor/wasm2c/wasm-rt-impl.c"
  "${CODEPIT_HIGHLIGHTS_ROOT}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/codepithighlights+autolinking.cmake)

target_include_directories(
  codepithighlights
  PRIVATE "${CODEPIT_HIGHLIGHTS_ROOT}/cpp" "${CODEPIT_HIGHLIGHTS_ROOT}/Vendor"
          "${CODEPIT_HIGHLIGHTS_ROOT}/Vendor/highlights" "${CODEPIT_HIGHLIGHTS_ROOT}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal
# handlers competing with ART's.
target_compile_definitions(
  codepithighlights PRIVATE WASM_RT_USE_MMAP=0 WASM_RT_MEMCHECK_BOUNDS_CHECK=1
                       WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# The lexers are generated code; keep them fast in debug builds too.
target_compile_options(codepithighlights PRIVATE -O2)

target_link_options(
  codepithighlights PRIVATE "-Wl,-z,common-page-size=16384" "-Wl,-z,max-page-size=16384"
)
