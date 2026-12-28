/** The home folder and the root contain every project; they only own what sits right in them. */
const isBroadFolder = (folder: string) => /^\/(?:(?:home|Users)\/[^/]+|root)?\/?$/.test(folder);

export const inside = (path: string, folder: string) =>
  path === folder ||
  (!isBroadFolder(folder) && path.startsWith(folder.endsWith("/") ? folder : `${folder}/`));
