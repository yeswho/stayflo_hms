import type { NextFetchEvent, NextRequest } from 'next/server';
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import createMiddleware from 'next-intl/middleware';
import { NextResponse } from 'next/server';
import { getLocalePrefix, routing } from './libs/I18nRouting';
import { encodeLastProperty, LAST_PROPERTY_COOKIE, propertySlugFromPath } from './libs/PropertyRouting';
import { SITE_PATH_HEADER } from './libs/SiteHost';
import { routeRequestHost } from './libs/SiteHostConfig';

const handleI18nRouting = createMiddleware(routing);

const notFound = () => new NextResponse('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

const isProtectedRoute = createRouteMatcher([
  '/dashboard(.*)',
  '/:locale/dashboard(.*)',
  '/onboarding(.*)',
  '/:locale/onboarding(.*)',
  // Platform admin (ADR-020): sign-in required here; requirePlatform() 404s anyone without a platform role
  '/admin(.*)',
  '/:locale/admin(.*)',
  // The hotel website's preview (Unit 10.1): editors only, through the page's own permission check
  '/site-preview(.*)',
  '/:locale/site-preview(.*)',
  // The partner portal (Unit 12.2, ADR-038): signed in, but outside any organization
  '/portal(.*)',
  '/:locale/portal(.*)',
]);

const isPortal = createRouteMatcher(['/portal(.*)', '/:locale/portal(.*)']);

const isAuthPage = createRouteMatcher([
  '/sign-in(.*)',
  '/:locale/sign-in(.*)',
  '/sign-up(.*)',
  '/:locale/sign-up(.*)',
]);

export default async function proxy(
  request: NextRequest,
  event: NextFetchEvent,
) {
  // Hotel websites by host (Units 10.2 and 10.4, ADR-031): before Clerk and next-intl, which never run on a site
  const route = routeRequestHost(request.headers.get('host'), request.nextUrl.pathname);
  if (route.kind === 'not_found') {
    return notFound();
  }
  if (route.kind === 'site' || route.kind === 'domain') {
    const url = request.nextUrl.clone();
    url.pathname = route.rewrite;
    // The guest's own path, so a site reached on its subdomain can send them to its own domain (Unit 10.4)
    const headers = new Headers(request.headers);
    headers.set(SITE_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.rewrite(url, { request: { headers } });
  }

  // Clerk keyless mode doesn't work with i18n, this is why we need to run the middleware conditionally
  if (
    isAuthPage(request) || isProtectedRoute(request)
  ) {
    return clerkMiddleware(async (auth, req) => {
      // Check if the current route is protected and requires authentication
      // If user is not authenticated, redirect them to the sign-in page with proper locale
      if (isProtectedRoute(req)) {
        const signInUrl = new URL(`${getLocalePrefix(req.nextUrl.pathname)}/sign-in`, req.url);
        // A partner signs in and comes back to the portal, not to the staff dashboard
        if (isPortal(req)) {
          signInUrl.searchParams.set('redirect_url', `${req.nextUrl.pathname}${req.nextUrl.search}`);
        }

        await auth.protect({
          unauthenticatedUrl: signInUrl.toString(),
        });
      }

      const authObj = await auth();

      // Redirect authenticated users without an organization to the organization selection page
      // This ensures users are properly associated with an organization before accessing the dashboard
      if (
        authObj.userId
        && !authObj.orgId
        && req.nextUrl.pathname.includes('/dashboard')
        && !req.nextUrl.pathname.endsWith('/organization-selection')
      ) {
        const orgSelection = new URL(
          `${getLocalePrefix(req.nextUrl.pathname)}/onboarding/organization-selection`,
          req.url,
        );

        return NextResponse.redirect(orgSelection);
      }

      const response = handleI18nRouting(req);

      // Remember the property for the /dashboard redirect (ADR-022). Only a hint: the page still
      // checks the slug against the session's org and grants, so a stale or forged value is harmless.
      // Written only when it changes: a server action whose response sets a cookie makes the router
      // re-render the whole page, so setting it on every request refreshed the page after every lookup
      // (and an effect that looks something up on a refresh then never stopped).
      const propertySlug = propertySlugFromPath(req.nextUrl.pathname);
      const remembered = authObj.orgId && propertySlug ? encodeLastProperty(authObj.orgId, propertySlug) : null;
      if (remembered && req.cookies.get(LAST_PROPERTY_COOKIE)?.value !== remembered) {
        response.cookies.set(LAST_PROPERTY_COOKIE, remembered, {
          path: '/',
          httpOnly: true,
          sameSite: 'lax',
          secure: req.nextUrl.protocol === 'https:',
          maxAge: 60 * 60 * 24 * 365,
        });
      }

      return response;
    })(request, event);
  }

  return handleI18nRouting(request);
}

export const config = {
  // Match all pathnames except for
  // - … if they start with `/api`, `/_next`, `/_vercel` or `monitoring`
  // - … the ones containing a dot (e.g. `favicon.ico`)
  // `/api` is excluded so next-intl doesn't rewrite route handlers to `/en/api/…`. Webhooks authenticate
  // by signature. Add `/api` paths back here when a route handler needs Clerk's `auth()`.
  matcher: '/((?!api|_next|_vercel|monitoring|.*\\..*).*)',
};
