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
import {
	renderChatPage,
	renderLoginPage,
	renderMessage,
	renderTyping,
	renderUsers,
	type ChatMessage,
	type MessagePayload,
} from "./render.ts";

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

// how long the typing indicator stays on after the last "typing: true"
const TYPING_TIMEOUT_MS = parseInt(process.env.TYPING_TIMEOUT_MS ?? "5000", 10) || 5000;

/** Strip HTML tags from a nick before logging it. */
const stripTags = (value: string): string => value.replace(/(<([^>]+)>)/gi, "");

const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8" };

//
// Chat state
//

const users: string[] = [];
const messageCache: ChatMessage[] = [];
let messageId = 1;

/** Every authorized WebSocket, keyed by identity in `data.nick`. */
const sockets = new Set<ServerWebSocket<WsData>>();

/** Currently shown typing indicators, keyed by nick; value is the auto-clear timer. */
const typingTimers = new Map<string, Timer>();

/** Data attached to every upgraded WebSocket in `data`. */
interface WsData {
	nick: string | null;
}

function send(ws: ServerWebSocket<WsData>, envelope: unknown): void {
	ws.send(JSON.stringify(envelope));
}

/** Send a JSON envelope to every socket except those owned by `exceptNick`. */
function broadcast(envelope: unknown, exceptNick?: string | null): void {
	const data = JSON.stringify(envelope);
	for (const ws of sockets) {
		if (exceptNick !== undefined && ws.data.nick === exceptNick) continue;
		ws.send(data);
	}
}

function broadcastUsers(): void {
	broadcast({ t: "users", html: renderUsers(users) });
}

function broadcastTyping(exceptNick?: string | null): void {
	broadcast({ t: "typing", html: renderTyping([...typingTimers.keys()]) }, exceptNick);
}

function clearTyping(nick: string): void {
	const timer = typingTimers.get(nick);
	if (timer !== undefined) {
		clearTimeout(timer);
		typingTimers.delete(nick);
	}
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
// POST /login — login form submits a urlencoded nick (full-page navigation)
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

	// If is already in with an active connection
	if (users.includes(nick)) {
		const hasActiveSocket = [...sockets].some((ws) => ws.data.nick === nick);
		if (hasActiveSocket) {
			return new Response(
				renderLoginPage({ nick: rawNick, error: "This nick is already in chat." }),
				{ status: 200, headers: HTML_HEADERS }
			);
		}
		// Stale record without sockets (e.g. the server kept the nick from a
		// previous login): replace it and allow logging in again.
	} else {
		users.push(nick);
		console.log("User %s joined.", stripTags(nick));
		broadcastUsers();
	}

	// Success: hand over the session cookie and send the browser to /chat.
	return new Response(null, {
		status: 302,
		headers: {
			Location: "/chat",
			"Set-Cookie": `nick=${encodeURIComponent(nick)}; Path=/; HttpOnly; SameSite=Lax`,
		},
	});
}

//
// POST /send — htmx form posts the message; the fragment goes back to the
// sender, everyone else receives it over WebSocket.
//

async function handleSend(req: Request): Promise<Response> {
	const nick = getNick(req);
	if (nick === null || !users.includes(nick)) {
		return new Response("Unauthorized", { status: 401 });
	}

	const contentType = req.headers.get("content-type") ?? "";
	let payload: MessagePayload;

	if (contentType.startsWith("multipart/form-data")) {
		// Early rejection before buffering the body at all.
		const declared = Number(req.headers.get("content-length") ?? "0");
		if (declared > MAX_BODY_SIZE) {
			return new Response("Payload Too Large", { status: 413 });
		}

		const form = await req.formData();
		const file = form.get("file");
		if (!(file instanceof File)) {
			return new Response("Bad Request", { status: 400 });
		}
		if (file.size > MAX_BODY_SIZE) {
			return new Response("Payload Too Large", { status: 413 });
		}

		// Files never touch the disk: they ride along as data URLs.
		const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
		payload = { type: file.type, name: file.name, url: `data:${file.type};base64,${base64}` };
	} else {
		const data = await req.formData();
		const text = typeof data.get("text") === "string" ? (data.get("text") as string).trim() : "";
		if (text === "") {
			return new Response("Bad Request", { status: 400 });
		}
		payload = { text };
	}

	const message: ChatMessage = {
		f: nick,
		m: payload,
		id: `msg_${messageId++}`,
	};

	messageCache.push(message);
	if (messageCache.length > CACHE_SIZE) {
		messageCache.shift(); // Remove the oldest message
	}

	const html = renderMessage(message);

	// Everyone gets it over WebSocket; the sender deduplicates by data-id.
	broadcast({ t: "msg", f: nick, text: payload.text, id: message.id, html });

	console.log("User %s sent message.", stripTags(nick));

	return new Response(html, { status: 200, headers: HTML_HEADERS });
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

		// A nick counts as authorized only when its cookie matches a live
		// session record. Requiring the live record (not just the cookie) keeps
		// a stale cookie — e.g. after a server restart, when `users` is empty —
		// from bouncing /chat -> WS 4401 -> /chat in a loop.
		const authorized = (): boolean => {
			const nick = getNick(req);
			return nick !== null && users.includes(nick);
		};

		const redirect = (to: string): Response =>
			new Response(null, { status: 302, headers: { Location: to } });

		// GET / — entry point: authorized visitors go to /chat, others to /login.
		if (pathname === "/" && req.method === "GET") {
			return redirect(authorized() ? "/chat" : "/login");
		}

		// GET /login — the login form; authorized visitors skip it.
		if (pathname === "/login" && req.method === "GET") {
			if (authorized()) return redirect("/chat");
			return new Response(renderLoginPage({}), { status: 200, headers: HTML_HEADERS });
		}

		// POST /login — process the form; success redirects to /chat.
		if (pathname === "/login" && req.method === "POST") {
			return handleLogin(req);
		}

		// GET /chat — the chat page; anonymous visitors go to /login.
		if (pathname === "/chat" && req.method === "GET") {
			const nick = getNick(req);
			if (nick === null || !users.includes(nick)) return redirect("/login");
			return new Response(renderChatPage(nick), { status: 200, headers: HTML_HEADERS });
		}

		if (pathname === "/send" && req.method === "POST") {
			return handleSend(req);
		}

		// Everything else is static content.
		return serveStatic(req);
	},

	websocket: {
		open(ws: ServerWebSocket<WsData>) {
			const nick = ws.data.nick;

			// Only logged-in nicks with a live record are allowed in.
			if (nick === null || !users.includes(nick)) {
				ws.close(4401, "unauthorized");
				return;
			}

			sockets.add(ws);

			// Tell this user who is already in...
			send(ws, { t: "users", html: renderUsers(users) });

			// ...and send the message cache.
			console.log("Going to send cache to %s", stripTags(nick));
			send(ws, { t: "history", html: messageCache.map(renderMessage).join("") });
		},

		message(ws: ServerWebSocket<WsData>, raw: string | Buffer) {
			let parsed: { t?: string; status?: boolean };
			try {
				parsed = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
			} catch {
				return; // ignore broken frames
			}

			if (parsed.t !== "typing") return;

			const nick = ws.data.nick;
			if (nick === null) return;

			if (parsed.status === true) {
				// (Re)start the auto-clear timer for this nick.
				clearTyping(nick);
				typingTimers.set(
					nick,
					setTimeout(() => {
						typingTimers.delete(nick);
						// The typing nick never sees his own indicator, not
						// even the auto-clear broadcast.
						broadcastTyping(nick);
					}, TYPING_TIMEOUT_MS)
				);
				console.log("%s is typing.", stripTags(nick));
			} else {
				clearTyping(nick);
			}

			// Everyone except the sender.
			broadcastTyping(nick);
		},

		close(ws: ServerWebSocket<WsData>) {
			sockets.delete(ws);

			const nick = ws.data.nick;
			if (nick === null) return;

			console.log("Got disconnect!");

			// Multi-tab: the record and the typing indicator die with the last socket.
			const stillOpen = [...sockets].some((other) => other.data.nick === nick);
			if (stillOpen) return;

			const index = users.indexOf(nick);
			if (index !== -1) users.splice(index, 1);

			clearTyping(nick);
			broadcastTyping();
			broadcastUsers();

			console.log("User %s left.", stripTags(nick));
		},
	},
});

console.log("Starting server on port %s", PORT);