import { ErrorHandler, Injectable } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { environment } from '../../environments/environment';

// ==========================================
// Errors in the browser
// ==========================================
// Every error Angular sees (and, with provideBrowserGlobalErrorListeners, uncaught errors and rejected
// promises) comes here. It's still printed to the console, and in production it's sent to the server
// (POST /api/client-errors), which passes it on to Sentry when error alerts are set up.
//
// * A failed API call isn't reported here: the server already reports its own errors.
// * At most 10 different errors per page load, each once.
// * After a deploy, a tab that was already open asks for page files that no longer exist. That shows up as
//   "Failed to fetch dynamically imported module". The page reloads once to get the new version.

const MAX_REPORTS = 10;
const RELOAD_KEY = 'atarline_reloaded_for_update';

const CHUNK_ERRORS = [
  'Failed to fetch dynamically imported module', // Chrome
  'error loading dynamically imported module', // Firefox
  'Importing a module script failed', // Safari
  'ChunkLoadError',
];

export const isOutdatedPageError = (message: string) => CHUNK_ERRORS.some((m) => message.includes(m));

const describe = (error: unknown): { message: string; stack?: string } => {
  const e = (error as { rejection?: unknown })?.rejection ?? error; // unwrapped promise rejections
  if (e instanceof Error) return { message: `${e.name}: ${e.message}`, stack: e.stack };
  if (typeof e === 'string') return { message: e };
  try {
    return { message: JSON.stringify(e) ?? String(e) };
  } catch {
    return { message: String(e) };
  }
};

@Injectable()
export class ReportingErrorHandler implements ErrorHandler {
  private sent = new Set<string>();

  handleError(error: unknown): void {
    console.error(error);
    if (error instanceof HttpErrorResponse) return;

    const { message, stack } = describe(error);
    if (isOutdatedPageError(message) && this.reloadOnce()) return;
    if (!environment.production) return;
    if (this.sent.size >= MAX_REPORTS || this.sent.has(message)) return;
    this.sent.add(message);

    const token = localStorage.getItem('atarline_token');
    // fetch, not HttpClient: the error might be in HttpClient or an interceptor
    fetch(`${environment.apiUrl}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        message: message.slice(0, 500),
        stack: stack?.slice(0, 4000),
        page: location.pathname,
      }),
      keepalive: true,
    }).catch(() => {
      // Offline or the server is down: nothing more to do
    });
  }

  /** Reloads to pick up a new version, at most once a minute (so a real outage can't loop) */
  private reloadOnce(): boolean {
    try {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      if (Date.now() - last < 60_000) return false;
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {
      return false;
    }
    location.reload();
    return true;
  }
}
