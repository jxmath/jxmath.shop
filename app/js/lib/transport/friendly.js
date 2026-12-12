import { classify, errorPage } from "./errors.js";

/**
 * Turns a failed request into a readable 502 page instead of an exception, so the service worker never shows its raw
 * "Internal Service Worker Error". Programming errors (kind "unknown") still throw, so real bugs stay visible.
 */
export function friendly(Transport) {
    return class extends Transport {
        async request(remote, method, body, headers, signal) {
            try {
                return await super.request(remote, method, body, headers, signal);
            } catch (error) {
                const kind = classify(error);
                if (signal?.aborted || kind === "unknown") throw error;
                console.warn(`${remote.href}: ${error?.message ?? error}`);
                return {
                    status: 502,
                    statusText: "Bad Gateway",
                    headers: [["content-type", "text/html; charset=utf-8"], ["cache-control", "no-store"]],
                    body: new Response(errorPage(remote, kind)).body,
                };
            }
        }
    };
}
