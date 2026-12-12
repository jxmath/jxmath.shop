import { friendly } from "./friendly.js";
import { fixHtmlMime } from "./mime.js";
import { resilient } from "./resilient.js";

/** The Epoxy transport: self-healing connection with server failover, correct HTML types for hosted games, readable errors. */
export const createTransport = (Transport, pool) => friendly(fixHtmlMime(resilient(Transport, pool)));
