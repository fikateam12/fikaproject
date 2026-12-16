// The staff and admin sign-in pages have no public link: they answer only at secret addresses, and
// their real routes (/auth/staff, /auth/admin) look like any missing page. Used by proxy.ts only, so
// the addresses never reach the browser's code. STAFF_SIGNIN_PATH and ADMIN_SIGNIN_PATH replace them
// without a code change (one path segment, letters, digits and dashes).

const DEFAULT_PATHS = {
  staff: "/staff-signin-5rfrb7cbc4",
  admin: "/admin-signin-7634btze6a2bb9",
} as const;

/** The routes the secret addresses show. */
export const SIGNIN_PAGES = { staff: "/auth/staff", admin: "/auth/admin" } as const;

export type SigninPaths = Record<keyof typeof DEFAULT_PATHS, string>;

const SEGMENT = /^\/[a-z0-9-]{8,80}$/;

function pathOf(value: string | undefined, fallback: string): string {
  const path = `/${(value ?? "").trim().replace(/^\/+|\/+$/g, "")}`.toLowerCase();
  return SEGMENT.test(path) ? path : fallback;
}

export function signinPaths(env: Record<string, string | undefined> = process.env): SigninPaths {
  return {
    staff: pathOf(env.STAFF_SIGNIN_PATH, DEFAULT_PATHS.staff),
    admin: pathOf(env.ADMIN_SIGNIN_PATH, DEFAULT_PATHS.admin),
  };
}

/** What a request path becomes: a sign-in page behind its secret address, hidden, or as it is. */
export function routeSignin(pathname: string, paths: SigninPaths): { show: string } | "hide" | null {
  const path = pathname.toLowerCase().replace(/\/+$/, "");
  if (path === paths.staff) return { show: SIGNIN_PAGES.staff };
  if (path === paths.admin) return { show: SIGNIN_PAGES.admin };
  for (const page of Object.values(SIGNIN_PAGES)) {
    if (path === page || path.startsWith(`${page}/`)) return "hide";
  }
  return null;
}

/**
 * True when a sign-in page still answers at its address in this code. The code is in a public
 * repository, so production should set STAFF_SIGNIN_PATH and ADMIN_SIGNIN_PATH to addresses of its own.
 */
export function usesDefaultSigninPaths(env: Record<string, string | undefined> = process.env): boolean {
  const paths = signinPaths(env);
  return paths.staff === DEFAULT_PATHS.staff || paths.admin === DEFAULT_PATHS.admin;
}
