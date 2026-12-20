/**
 * Simple plug & play, zero-config chat.
 *
 * Runtime: Bun - it runs TypeScript natively and loads `.env` files
 * automatically, so `dotenv` is not needed. Static files are served
 * straight from the filesystem with `Bun.file`, so `express` is not
 * needed either. The only runtime dependency left is `socket.io`.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, sep } from "node:path";
import { Readable } from "node:stream";
import { Server } from "socket.io";

//
// Types
//

/** Message payload sent by clients: plain text and/or a shared file. */
interface MessagePayload {
	text?: string;
	type?: string;
	name?: string;
	url?: string;
}

/** Chat message as it is cached on the server and broadcast to clients. */
interface ChatMessage {
	f: string;
	m: MessagePayload;
	id: string;
}

/** Events emitted by the server. */
interface ServerToClientEvents {
	"force-login": (reason: string) => void;
	start: (data: { users: string[] }) => void;
	"previous-msg": (data: { msgs: ChatMessage[] }) => void;
	ue: (data: { nick: string }) => void;
	ul: (data: { nick: string }) => void;
	"new-msg": (message: ChatMessage) => void;
	typing: (data: { status: boolean; nick: string }) => void;
}

/** Events received from clients. */
interface ClientToServerEvents {
	login: (data: { nick: string }) => void;
	"send-msg": (data: { m: MessagePayload }) => void;
	typing: (typing: boolean) => void;
}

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

const MAX_HTTP_BUFFER_SIZE_IN_MB = parseInt(process.env.MAX_HTTP_BUFFER_SIZE_MB || "1", 10);

// default cache size to zero. override in environment
const CACHE_SIZE = parseInt(process.env.CACHE_SIZE ?? "0", 10) || 0;

// socket.io is mounted under this path, everything else is static content.
const SOCKET_IO_PATH = "/socket.io";

/** Strip HTML tags from a nick before logging it. */
const stripTags = (value: string): string => value.replace(/(<([^>]+)>)/gi, "");

//
// Static files (replaces express.static)
//

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
	let pathname: string;
	try {
		pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
	} catch {
		res.writeHead(400, { "Content-Type": "text/plain" }).end("Bad Request");
		return;
	}

	// Resolve inside the html directory and block path traversal.
	const filePath = join(HTML_DIR, pathname);
	if (filePath !== HTML_DIR && !filePath.startsWith(HTML_DIR + sep)) {
		res.writeHead(403, { "Content-Type": "text/plain" }).end("Forbidden");
		return;
	}

	let file: ReturnType<typeof Bun.file>;
	try {
		file = Bun.file(filePath);
		let stats = await file.stat();

		// Directories are served through their index.html, like express.static does.
		if (stats.isDirectory()) {
			file = Bun.file(join(filePath, "index.html"));
			stats = await file.stat();
		}

		res.writeHead(200, {
			"Content-Type": file.type || "application/octet-stream",
			"Content-Length": file.size,
			"Last-Modified": new Date(stats.mtime).toUTCString(),
		});
	} catch {
		res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
		return;
	}

	if (req.method === "HEAD") {
		res.end();
		return;
	}

	Readable.fromWeb(file.stream() as unknown as ReadableStream).pipe(res);
}

//
// HTTP server: static files + socket.io on the same port
//

const server = createServer((req, res) => {
	const url = req.url ?? "";

	// socket.io handles its own path (polling and websocket upgrade).
	if (url === SOCKET_IO_PATH || url.startsWith(SOCKET_IO_PATH + "/")) {
		return;
	}

	void serveStatic(req, res);
});

server.on("error", (error: NodeJS.ErrnoException) => {
	console.error("Server error: %s", error.message);
	process.exit(1);
});

const io = new Server<ClientToServerEvents, ServerToClientEvents>(server, {
	maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE_IN_MB * 1024 * 1024,
});

//
// Chat state
//

const users: string[] = [];
const messageCache: ChatMessage[] = [];
let messageId = 1;

io.on("connection", (socket) => {
	console.log("New connection!");

	let nick: string | null = null;

	socket.on("login", (data) => {
		// Security checks
		const trimmedNick = typeof data?.nick === "string" ? data.nick.trim() : "";

		// If is empty
		if (trimmedNick === "") {
			socket.emit("force-login", "Nick can't be empty.");
			nick = null;
			return;
		}

		// If is already in
		if (users.includes(trimmedNick)) {
			socket.emit("force-login", "This nick is already in chat.");
			nick = null;
			return;
		}

		// Save nick
		nick = trimmedNick;
		users.push(trimmedNick);

		console.log("User %s joined.", stripTags(nick));
		socket.join("main");

		// Tell everyone, that user joined
		io.to("main").emit("ue", {
			nick,
		});

		// Tell this user who is already in
		socket.emit("start", {
			users,
		});

		// Send the message cache to the new user
		console.log("Going to send cache to %s", nick);
		socket.emit("previous-msg", {
			msgs: messageCache,
		});
	});

	socket.on("send-msg", (data) => {
		// If is logged in
		if (nick === null) {
			socket.emit("force-login", "You need to be logged in to send message.");
			return;
		}

		const message: ChatMessage = {
			f: nick,
			m: data?.m ?? {},
			id: `msg_${messageId++}`,
		};

		messageCache.push(message);
		if (messageCache.length > CACHE_SIZE) {
			messageCache.shift(); // Remove the oldest message
		}

		// Send everyone message
		io.to("main").emit("new-msg", message);

		console.log("User %s sent message.", stripTags(nick));
	});

	socket.on("typing", (typing) => {
		// Only logged in users
		if (nick !== null) {
			socket.broadcast.to("main").emit("typing", {
				status: typing,
				nick,
			});

			console.log("%s %s typing.", stripTags(nick), typing ? "is" : "is not");
		}
	});

	socket.on("disconnect", () => {
		console.log("Got disconnect!");

		if (nick !== null) {
			// Remove user from users
			users.splice(users.indexOf(nick), 1);

			// Tell everyone user left
			io.to("main").emit("ul", {
				nick,
			});

			console.log("User %s left.", stripTags(nick));
			socket.leave("main");
			nick = null;
		}
	});
});

server.listen(PORT, () => {
	console.log("Starting server on port %s", PORT);
});