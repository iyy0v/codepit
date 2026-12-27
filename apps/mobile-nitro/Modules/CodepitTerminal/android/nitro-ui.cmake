set(CODEPIT_REPO_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../../../..")
set(CODEPIT_GHOSTTY_JNILIBS "${CODEPIT_REPO_ROOT}/apps/mobile/modules/codepit-terminal/android/src/main/jniLibs")

add_library(codepit-ghostty-vt SHARED IMPORTED)
set_target_properties(
  codepit-ghostty-vt
  PROPERTIES IMPORTED_LOCATION "${CODEPIT_GHOSTTY_JNILIBS}/${ANDROID_ABI}/libghostty-vt.so"
)

target_include_directories(
  CodepitTerminal
  PRIVATE "${CODEPIT_REPO_ROOT}/native/libghostty-vt/include"
)

target_link_libraries(CodepitTerminal codepit-ghostty-vt log)

# CodepitTerminal is linked into NitroUIRuntime as a STATIC archive without --whole-archive,
# so lld drops CodepitTerminalJni.cpp.o because its Java_* JNI exports are only resolved via dlsym.
target_sources(
  NitroUIRuntime
  PRIVATE "${CMAKE_CURRENT_LIST_DIR}/src/main/cpp/CodepitTerminalJni.cpp"
)
target_include_directories(
  NitroUIRuntime
  PRIVATE "${CODEPIT_REPO_ROOT}/native/libghostty-vt/include"
)
target_link_libraries(NitroUIRuntime PRIVATE codepit-ghostty-vt log)
