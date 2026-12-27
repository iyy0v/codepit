(() => {
  const finish = () => {
    globalThis.__codepitPreviewComposition?.resolve();
    delete globalThis.__codepitPreviewComposition;
  };
  document.addEventListener(
    "compositionstart",
    () => {
      finish();
      globalThis.__codepitPreviewComposition = Promise.withResolvers();
    },
    true,
  );
  document.addEventListener("compositionend", finish, true);
  document.addEventListener("blur", finish, true);
})();
