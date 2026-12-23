/**
 * Simple plug & play, zero-config chat.
 *
 * Runtime: Bun — it runs TypeScript natively and loads `.env` files
 * automatically, so `dotenv` is not needed. Static files are served
 * straight from the filesystem with `Bun.file`, WebSocket is the native
 * one — zero runtime dependencies.
 */
import { join, sep } from "node:path";
import type { ServerWebSocket } from "bun";
import { renderChatPage, renderLoginPage, type ChatMessage } from "./render.ts";

//
// Configuration
//

const HTML_DIR = join(import.meta.dirname, "html");

const rawPort = process.argv[2] ?? process.env.PORT;
const PORT = Number(rawPort || 8090);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
	console.error(`Invalid port: ${rawPort}`);
	process.exit(1);
}

const MAX_HTTP_BUFFER_SIZE_IN_MB = parseInt(process.env.MAX_HTTP_BUFFER_SIZE_MB || "10", 10);

/** Upper bound for request bodies (message text and files). */
const MAX_BODY_SIZE = MAX_HTTP_BUFFER_SIZE_IN_MB * 1024 * 1024;

// default cache size to zero. override in environment
const CACHE_SIZE = parseInt(process.env.CACHE_SIZE ?? "0", 10) || 0;

/** Strip HTML tags from a nick before logging it. */
const stripTags = (value: string): string => value.replace(/(<([^>]+)>)/gi, "");

const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8" };

//
// Chat state
//

const users: string[] = [];
const messageCache: ChatMessage[] = [];
let messageId = 1;

/** Data attached to every upgraded WebSocket in `data`. */
interface WsData {
	nick: string | null;
}

/** Read the URL-encoded `nick` cookie, or null. */
function getNick(req: Request): string | null {
	const cookie = req.headers.get("cookie");
	if (!cookie) return null;

	for (const part of cookie.split(";")) {
		const index = part.indexOf("=");
		if (index === -1) continue;
		if (part.slice(0, index).trim() !== "nick") continue;

		const value = part.slice(index + 1).trim();
		try {
			return decodeURIComponent(value);
		} catch {
			return null;
		}
	}
	return null;
}

//
// Static files
//

async function serveStatic(req: Request): Promise<Response> {
	let pathname: string;
	try {
		pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
	} catch {
		return new Response("Bad Request", { status: 400 });
	}

	// Resolve inside the html directory and block path traversal.
	const filePath = join(HTML_DIR, pathname);
	if (filePath !== HTML_DIR && !filePath.startsWith(HTML_DIR + sep)) {
		return new Response("Forbidden", { status: 403 });
	}

	let file = Bun.file(filePath);
	let stats: Awaited<ReturnType<typeof file.stat>>;
	try {
		stats = await file.stat();

		// Directories are served through their index.html.
		if (stats.isDirectory()) {
			file = Bun.file(join(filePath, "index.html"));
			stats = await file.stat();
		}
	} catch {
		return new Response("Not Found", { status: 404 });
	}

	const headers = {
		"Content-Type": file.type || "application/octet-stream",
		"Content-Length": String(file.size),
		"Last-Modified": new Date(stats.mtime).toUTCString(),
	};

	if (req.method === "HEAD") {
		return new Response(null, { status: 200, headers });
	}

	return new Response(file, { status: 200, headers });
}

//
// POST /login — htmx form submits a urlencoded nick
//

async function handleLogin(req: Request): Promise<Response> {
	const data = await req.formData();
	const rawNick = typeof data.get("nick") === "string" ? (data.get("nick") as string) : "";
	const nick = rawNick.trim();

	// If is empty
	if (nick === "") {
		return new Response(renderLoginPage({ nick: rawNick, error: "Nick can't be empty." }), {
			status: 200,
			headers: HTML_HEADERS,
		});
	}

	// If is already in
	if (users.includes(nick)) {
		return new Response(renderLoginPage({ nick: rawNick, error: "This nick is already in chat." }), {
			status: 200,
			headers: HTML_HEADERS,
		});
	}

	// Save nick
	users.push(nick);
	console.log("User %s joined.", stripTags(nick));

	return new Response(renderChatPage(nick), {
		status: 200,
		headers: {
			...HTML_HEADERS,
			"Set-Cookie": `nick=${encodeURIComponent(nick)}; Path=/; HttpOnly; SameSite=Lax`,
		},
	});
}

//
// HTTP + WebSocket server on a single port
//

Bun.serve<WsData>({
	port: PORT,

	fetch(req, server) {
		const { pathname } = new URL(req.url);

		// WebSocket upgrade; the nick rides along in `data` for the handler.
		if (pathname === "/ws") {
			if (server.upgrade(req, { data: { nick: getNick(req) } })) {
				return; // response was sent by the upgrade
			}
			return new Response("Bad Request", { status: 400 });
		}

		// Pages: the login form or the chat, depending on the cookie.
		if (pathname === "/" && req.method === "GET") {
			const nick = getNick(req);
			return new Response(nick !== null ? renderChatPage(nick) : renderLoginPage({}), {
				status: 200,
				headers: HTML_HEADERS,
			});
		}

		if (pathname === "/login" && req.method === "POST") {
			return handleLogin(req);
		}

		// Everything else is static content.
		return serveStatic(req);
	},

	websocket: {
		open(_ws: ServerWebSocket<WsData>) {
			// Filled in Task 3.
		},
	},
});

console.log("Starting server on port %s", PORT);