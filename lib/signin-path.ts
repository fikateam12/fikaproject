// The staff and admin sign-in pages have secret addresses that no link on the site gives away. A
// device that signed in at one remembers it, so a signed-out or expired session goes back there;
// any other device goes to the home page.

const KEY = "fika_signin_path";

/** Keeps the address of the sign-in page on screen, for this device. */
export function rememberSigninPath(): void {
  try {
    localStorage.setItem(KEY, window.location.pathname);
  } catch {
    // Storage blocked: the person keeps their own bookmark.
  }
}

/** The staff or admin sign-in address this device used, or the home page. */
export function signinPathOnDevice(): string {
  try {
    const path = localStorage.getItem(KEY);
    if (path && /^\/[a-z0-9-]+$/i.test(path)) return path;
  } catch {
    // As if never signed in here.
  }
  return "/";
}
