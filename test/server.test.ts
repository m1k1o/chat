/**
 * End-to-end smoke tests: boots the real server with Bun and exercises
 * both the static file serving and the full socket.io chat protocol.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import type { Subprocess } from "bun";
import { io, type Socket } from "socket.io-client";

const PORT = 8971;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const CACHE_SIZE = 5;

let serverProcess: Subprocess | undefined;

function startServer(): Subprocess {
	return Bun.spawn({
		cmd: ["bun", "server.ts", String(PORT)],
		cwd: resolve(import.meta.dirname, ".."),
		env: { ...process.env, CACHE_SIZE: String(CACHE_SIZE) },
		stdout: "pipe",
		stderr: "pipe",
	});
}

async function waitForServer(timeoutMs = 15_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(BASE_URL + "/");
			if (res.ok) return;
		} catch {
			// not up yet
		}
		await Bun.sleep(100);
	}
	throw new Error("Server did not start in time.");
}

function connect(): Socket {
	return io(BASE_URL, {
		forceNew: true,
		reconnection: false,
		transports: ["websocket"],
	});
}

function once<T>(socket: Socket, event: string, timeoutMs = 5_000): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`Timeout waiting for "${event}".`)), timeoutMs);
		socket.once(event, (data: T) => {
			clearTimeout(timer);
			resolve(data);
		});
	});
}

interface ChatMessage {
	f: string;
	m: { text?: string; type?: string; name?: string; url?: string };
	id: string;
}

let sentMessages = 0;

function sendMessage(socket: Socket, text: string): Promise<ChatMessage> {
	const received = once<ChatMessage>(socket, "new-msg");
	socket.emit("send-msg", { m: { text } });
	sentMessages++;
	return received;
}

const sockets: Socket[] = [];

function trackedConnect(): Socket {
	const socket = connect();
	sockets.push(socket);
	return socket;
}

beforeAll(async () => {
	serverProcess = startServer();
	await waitForServer();
});

afterAll(() => {
	for (const socket of sockets) socket.close();
	serverProcess?.kill();
});

describe("static files", () => {
	test("serves index.html on root", async () => {
		const res = await fetch(BASE_URL + "/");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/html");
		expect(await res.text()).toContain("<title>Chat</title>");
	});

	test("serves static assets with correct content type", async () => {
		const res = await fetch(BASE_URL + "/static/scripts/chat.js");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("javascript");
	});

	test("streams binary files intact", async () => {
		const res = await fetch(BASE_URL + "/static/beep.ogg");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("audio/ogg");

		const served = new Uint8Array(await res.arrayBuffer());
		const original = new Uint8Array(await Bun.file("html/static/beep.ogg").arrayBuffer());
		expect(served.length).toBe(original.length);
		expect(served).toEqual(original);
	});

	test("answers HEAD requests without a body", async () => {
		const res = await fetch(BASE_URL + "/", { method: "HEAD" });
		expect(res.status).toBe(200);
		expect((await res.text()).length).toBe(0);
	});

	test("returns 404 for missing files", async () => {
		const res = await fetch(BASE_URL + "/nope.txt");
		expect(res.status).toBe(404);
	});

	test("blocks path traversal", async () => {
		// %2f is not treated as a path separator by the URL parser, so the
		// traversal sequence reaches the server and must be rejected there.
		const res = await fetch(BASE_URL + "/..%2fpackage.json");
		expect(res.status).toBe(403);
	});
});

describe("chat protocol", () => {
	let alice: Socket;
	let bob: Socket;

	test("login returns the user list and an empty cache", async () => {
		alice = trackedConnect();

		const started = once<{ users: string[] }>(alice, "start");
		const previous = once<{ msgs: ChatMessage[] }>(alice, "previous-msg");
		alice.emit("login", { nick: "alice" });

		expect((await started).users).toEqual(["alice"]);
		expect((await previous).msgs).toEqual([]);
	});

	test("rejects empty and duplicated nicks", async () => {
		const intruder = trackedConnect();

		const emptyNick = once<string>(intruder, "force-login");
		intruder.emit("login", { nick: "   " });
		expect(await emptyNick).toBe("Nick can't be empty.");

		const duplicated = once<string>(intruder, "force-login");
		intruder.emit("login", { nick: " alice " });
		expect(await duplicated).toBe("This nick is already in chat.");

		intruder.close();
	});

	test("broadcasts join events and messages", async () => {
		bob = trackedConnect();

		const bobJoined = once<{ nick: string }>(alice, "ue");
		const bobStarted = once<{ users: string[] }>(bob, "start");
		bob.emit("login", { nick: "bob" });

		expect((await bobJoined).nick).toBe("bob");
		expect((await bobStarted).users).toEqual(["alice", "bob"]);

		const fromBob = sendMessage(bob, "hello");
		expect((await once<ChatMessage>(alice, "new-msg")).m.text).toBe("hello");
		const echoed = await fromBob;
		expect(echoed.f).toBe("bob");
		expect(echoed.m).toEqual({ text: "hello" });
		expect(echoed.id).toMatch(/^msg_\d+$/);
	});

	test("rejects messages from anonymous sockets", async () => {
		const anonymous = trackedConnect();

		const forced = once<string>(anonymous, "force-login");
		anonymous.emit("send-msg", { m: { text: "yo" } });
		expect(await forced).toBe("You need to be logged in to send message.");

		anonymous.close();
	});

	test("broadcasts typing indicators to everyone but the sender", async () => {
		let aliceSawTyping = false;
		alice.on("typing", () => {
			aliceSawTyping = true;
		});

		const bobSeesTyping = once<{ status: boolean; nick: string }>(bob, "typing");
		alice.emit("typing", true);

		expect(await bobSeesTyping).toEqual({ status: true, nick: "alice" });
		await Bun.sleep(250);
		expect(aliceSawTyping).toBe(false);
	});

	test("caches only the last CACHE_SIZE messages for newcomers", async () => {
		// send enough messages to overflow the cache
		const messages: ChatMessage[] = [];
		for (let i = 0; i < CACHE_SIZE + 2; i++) {
			messages.push(await sendMessage(alice, `cached-${i}`));
		}

		const latecomer = trackedConnect();
		const previous = once<{ msgs: ChatMessage[] }>(latecomer, "previous-msg");
		latecomer.emit("login", { nick: "carol" });

		const { msgs } = await previous;
		expect(msgs.length).toBe(CACHE_SIZE);
		expect(msgs[msgs.length - 1].id).toBe(messages[messages.length - 1].id);
		expect(msgs[0].id).toBe(messages[messages.length - CACHE_SIZE].id);

		// wait for carol's leave event so it does not leak into the next test
		const carolLeft = once<{ nick: string }>(alice, "ul");
		latecomer.close();
		expect((await carolLeft).nick).toBe("carol");
	});

	test("frees the nick when a user disconnects", async () => {
		const bobLeft = once<{ nick: string }>(alice, "ul");
		bob.close();
		expect((await bobLeft).nick).toBe("bob");

		// the nick can be used again
		const reborn = trackedConnect();
		const started = once<{ users: string[] }>(reborn, "start");
		reborn.emit("login", { nick: "bob" });
		expect((await started).users).toContain("bob");

		reborn.close();
	});
});
