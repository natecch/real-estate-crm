/**
 * fetch for Supabase with a time limit.
 *
 * Connections to Supabase sometimes stall without an error. Anything that only reads is
 * tried again on a stall. Anything that saves is sent once, because a stalled save may
 * have gone through. (supabase-js retries failed reads itself, but not slow ones, and its
 * own `timeout` option turns its retry off.)
 */

export const READ_LIMITS_MS = [4000, 4000, 8000];
export const WRITE_LIMIT_MS = 20000;

const NO_BODY = [204, 205, 304];

// Signing in changes no records, so it can be repeated too
const isRead = (method, url) => ['GET', 'HEAD'].includes(method)
  || (url.pathname.endsWith('/auth/v1/token') && url.searchParams.get('grant_type') === 'password');

function timeoutError(read) {
  const error = new Error(read
    ? 'The database took too long to answer. Please try again.'
    : 'The database took too long to answer. Your change may have been saved, so check before trying again.');
  error.name = 'Timeout';
  error.code = 'ABORT_ERR'; // tells supabase-js not to start its own retries on top
  return error;
}

export const makeTimedFetch = ({ readLimits = READ_LIMITS_MS, writeLimit = WRITE_LIMIT_MS } = {}) => async (input, init = {}) => {
  const url = new URL(input);
  const method = (init.method || 'GET').toUpperCase();
  const read = isRead(method, url);
  const limits = read ? readLimits : [writeLimit];

  for (const [i, ms] of limits.entries()) {
    const limit = AbortSignal.timeout(ms);
    try {
      const res = await fetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit });
      // Read the body here, so a stall halfway through it counts as well
      const body = method === 'HEAD' || NO_BODY.includes(res.status) ? null : await res.arrayBuffer();
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      if (!limit.aborted || init.signal?.aborted) throw e;
      // Path only: the query can hold phone numbers
      console.warn(`Supabase stalled: ${method} ${url.pathname}, ${ms} ms, attempt ${i + 1} of ${limits.length}`);
    }
  }
  throw timeoutError(read);
};

export const timedFetch = makeTimedFetch();
