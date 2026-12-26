/**
 * End-to-end tests: boots the real server (Bun.serve) and exercises
 * static files, login over a plain POST form and (later tasks) the native
 * WebSocket protocol.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import type { Subprocess } from "bun";

const PORT = 8971;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const CACHE_SIZE = 5;

let serverProcess: Subprocess | undefined;

function startServer(): Subprocess {
	return Bun.spawn({
		// process.execPath is the real bun binary; spawning "bun" by name can
		// hit an npm shim on Windows and orphan the server on kill().
		cmd: [process.execPath, "server.ts", String(PORT)],
		cwd: resolve(import.meta.dirname, ".."),
		env: {
			...process.env,
			CACHE_SIZE: String(CACHE_SIZE),
			MAX_HTTP_BUFFER_SIZE_MB: "1",
			TYPING_TIMEOUT_MS: "300",
		},
		stdout: "pipe",
		stderr: "pipe",
	});
}

async function waitForServer(timeoutMs = 15_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(BASE_URL + "/");
			if (res.status > 0) return;
		} catch {
			// not up yet
		}
		await Bun.sleep(100);
	}
	throw new Error("Server did not start in time.");
}

function postLogin(nick: string): Promise<Response> {
	return fetch(BASE_URL + "/login", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ nick }),
		// Success is a 302 to /chat; "manual" keeps the redirect response (with
		// its Set-Cookie) instead of following it and losing the cookie.
		redirect: "manual",
	});
}

/** Log in via POST /login and return the raw cookie pair ("nick=alice"). */
async function login(nick: string): Promise<string> {
	// The server may not have processed a previous socket close yet (the
	// client sees the close frame first), so retry briefly.
	const deadline = Date.now() + 2_000;
	for (;;) {
		const res = await postLogin(nick);
		const setCookie = res.headers.get("set-cookie");
		if (setCookie) return setCookie.split(";")[0];

		if (Date.now() >= deadline) {
			const body = await res.text();
			throw new Error(
				`POST /login "${nick}" did not set a cookie: ${res.status} ${body.slice(0, 200)}`
			);
		}
		await Bun.sleep(50);
	}
}

function cookieHeader(nick: string): string {
	return `nick=${encodeURIComponent(nick)}`;
}

/** A server->client JSON envelope (Task 3/4 shapes). */
interface Envelope {
	t: string;
	html?: string;
	f?: string;
	text?: string;
	id?: string;
}

/** A native WebSocket client that logs every envelope and waits for types. */
function wsClient(cookie: string | null) {
	const url = `ws://127.0.0.1:${PORT}/ws`;
	// Bun's WebSocket accepts `headers` (Bun extension); double-cast for tsc.
	const ws =
		cookie === null
			? new WebSocket(url)
			: new WebSocket(
					url,
					{ headers: { cookie } } as unknown as ConstructorParameters<typeof WebSocket>[1]
				);

	const log: Envelope[] = [];
	const closed = new Promise<number>((resolve) => {
		ws.onclose = (event) => resolve(event.code);
	});
	ws.onmessage = (event) => {
		try {
			log.push(JSON.parse(String(event.data)) as Envelope);
		} catch {
			// ignore broken frames
		}
	};

	return {
		ws,
		log,
		closed,
		send(payload: unknown): void {
			ws.send(JSON.stringify(payload));
		},
		async waitFor(type: string, from = 0, timeoutMs = 5_000) {
			const deadline = Date.now() + timeoutMs;
			while (Date.now() < deadline) {
				for (let i = from; i < log.length; i++) {
					if (log[i].t === type) return { envelope: log[i], index: i };
				}
				await Bun.sleep(20);
			}
			throw new Error(`Timeout waiting for "${type}" after index ${from}.`);
		},
	};
}

beforeAll(async () => {
	serverProcess = startServer();
	await waitForServer();
});

afterAll(async () => {
	serverProcess?.kill();
	await serverProcess?.exited;
});

describe("static files", () => {
	test("serves the app HTML at the entry point", async () => {
		// Root now redirects (302) to /login; following it lands on the app HTML.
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
		const res = await fetch(BASE_URL + "/static/scripts/chat.js", { method: "HEAD" });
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

let aliceCookie = "";

describe("login", () => {
	test("anonymous root redirects to /login", async () => {
		const res = await fetch(BASE_URL + "/", { redirect: "manual" });
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/login");
	});

	test("GET /login serves the login form", async () => {
		const res = await fetch(BASE_URL + "/login");
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain('method="post" action="/login"');
		expect(html).not.toContain('hx-post="/send"');
	});

	test("rejects an empty nick", async () => {
		const res = await fetch(BASE_URL + "/login", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ nick: "   " }),
		});
		expect(res.status).toBe(200);
		// The apostrophe is HTML-escaped; the browser renders it as-is.
		expect(await res.text()).toContain("Nick can&#39;t be empty.");
	});

	test("accepts a fresh nick, sets the cookie and redirects to /chat", async () => {
		const res = await postLogin("alice");
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/chat");

		const setCookie = res.headers.get("set-cookie") ?? "";
		expect(setCookie).toContain("nick=alice");
		expect(setCookie).toContain("HttpOnly");
		expect(setCookie).toContain("SameSite=Lax");

		aliceCookie = setCookie.split(";")[0];
	});

	test("root with a cookie redirects to /chat", async () => {
		const res = await fetch(BASE_URL + "/", {
			headers: { cookie: aliceCookie },
			redirect: "manual",
		});
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/chat");
	});

	test("GET /chat with a cookie serves the chat page", async () => {
		const res = await fetch(BASE_URL + "/chat", { headers: { cookie: aliceCookie } });
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain('data-nick="alice"');
		expect(html).toContain('hx-post="/send"');
	});

	test("GET /chat anonymous redirects to /login", async () => {
		const res = await fetch(BASE_URL + "/chat", { redirect: "manual" });
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/login");
	});

	test("GET /login with a cookie redirects to /chat", async () => {
		const res = await fetch(BASE_URL + "/login", {
			headers: { cookie: aliceCookie },
			redirect: "manual",
		});
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/chat");
	});
});

describe("websocket", () => {
	let alice: ReturnType<typeof wsClient>;

	test("rejects a socket without a cookie", async () => {
		const anon = wsClient(null);
		expect(await anon.closed).toBe(4401);
	});

	test("rejects a socket with an unknown nick", async () => {
		const ghost = wsClient(cookieHeader("ghost"));
		expect(await ghost.closed).toBe(4401);
	});

	test("alice gets the users list and an empty history on connect", async () => {
		alice = wsClient(aliceCookie);

		const users = await alice.waitFor("users");
		expect(users.envelope.html).toContain("alice");

		const history = await alice.waitFor("history");
		expect(history.envelope.html).toBe("");
	});

	test("rejects login for a nick with an active socket", async () => {
		// alice's socket is open now, so the nick is taken
		const res = await postLogin(" alice ");
		expect(res.status).toBe(200);
		expect(await res.text()).toContain("This nick is already in chat.");
	});

	test("broadcasts users when bob joins and leaves", async () => {
		const usersBefore = (await alice.waitFor("users")).index;

		const bobCookie = await login("bob");
		const bob = wsClient(bobCookie);
		await bob.waitFor("users");

		const joined = await alice.waitFor("users", usersBefore + 1);
		expect(joined.envelope.html).toContain("bob");

		bob.ws.close();
		await bob.closed;

		const left = await alice.waitFor("users", joined.index + 1);
		expect(left.envelope.html).not.toContain("bob");

		// the nick is free again: re-login succeeds (302 to /chat + cookie)
		const res = await postLogin("bob");
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/chat");
		expect(res.headers.get("set-cookie")).toContain("nick=bob");
	});

	test("broadcasts typing to everyone but the sender", async () => {
		const bob = wsClient(await login("bob"));
		await bob.waitFor("users");

		const aliceMark = alice.log.length;

		alice.send({ t: "typing", status: true });

		const typing = await bob.waitFor("typing");
		expect(typing.envelope.html).toContain("alice");

		// the sender never receives his own typing indicator (note: bob's
		// leave broadcast in the previous test is a legitimate typing frame,
		// so only the window after our send counts)
		await Bun.sleep(350);
		expect(alice.log.slice(aliceMark).some((e) => e.t === "typing")).toBe(false);

		// stopping typing clears the indicator
		alice.send({ t: "typing", status: false });
		const stopped = await bob.waitFor("typing", typing.index + 1);
		expect(stopped.envelope.html).not.toContain("alice");

		bob.ws.close();
		await bob.closed;
	});

	test("clears the typing indicator after the timeout", async () => {
		const bob = wsClient(await login("bob"));
		await bob.waitFor("users");

		alice.send({ t: "typing", status: true });
		await bob.waitFor("typing"); // indicator appeared (TYPING_TIMEOUT_MS is 300 here)

		// wait for the auto-clear broadcast
		const deadline = Date.now() + 3_000;
		let last: Envelope | undefined;
		while (Date.now() < deadline) {
			const typings = bob.log.filter((e) => e.t === "typing");
			last = typings[typings.length - 1];
			if (last && last.html === "") break;
			await Bun.sleep(50);
		}
		expect(last?.html).toBe("");

		bob.ws.close();
		await bob.closed;
	});

	test("clears the typing indicator when the user leaves", async () => {
		const bob = wsClient(await login("bob"));
		await bob.waitFor("users");

		// bob's leave in a previous test broadcast an empty typing frame;
		// only frames after this mark belong to the current episode
		const aliceMark = alice.log.length;
		bob.send({ t: "typing", status: true });
		const typing = await alice.waitFor("typing", aliceMark);
		expect(typing.envelope.html).toContain("bob");

		bob.ws.close();
		await bob.closed;

		const after = await alice.waitFor("typing", typing.index + 1);
		expect(after.envelope.html).not.toContain("bob");
	});
});

describe("send text", () => {
	let bob: ReturnType<typeof wsClient>;
	let lastId = "";

	function postSend(text: string, cookie: string | null = aliceCookie): Promise<Response> {
		return fetch(BASE_URL + "/send", {
			method: "POST",
			headers: {
				...(cookie !== null ? { cookie } : {}),
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: new URLSearchParams({ text }),
		});
	}

	function fragmentId(html: string): string {
		const match = html.match(/data-id="(msg_\d+)"/);
		if (!match) throw new Error(`No message id in fragment: ${html.slice(0, 200)}`);
		return match[1];
	}

	test("sends text and broadcasts it with the same id", async () => {
		bob = wsClient(await login("bob"));
		await bob.waitFor("users");

		const res = await postSend("hello");
		expect(res.status).toBe(200);

		const html = await res.text();
		expect(html).toContain("hello");
		lastId = fragmentId(html);

		const msg = await bob.waitFor("msg");
		expect(msg.envelope.f).toBe("alice");
		expect(msg.envelope.text).toBe("hello");
		expect(msg.envelope.id).toBe(lastId);
		// the WS echo carries the very same fragment the sender got
		expect(msg.envelope.html).toBe(html);
	});

	test("rejects blank text without broadcasting or consuming an id", async () => {
		const bobMark = bob.log.length;

		const res = await postSend("   ");
		expect(res.status).toBe(400);

		await Bun.sleep(300);
		expect(bob.log.slice(bobMark).some((e) => e.t === "msg")).toBe(false);

		// the id counter did not advance: the next message keeps the sequence
		const next = await postSend("world");
		expect(next.status).toBe(200);
		const id = fragmentId(await next.text());
		expect(id).toBe(`msg_${Number(lastId.slice(4)) + 1}`);
		lastId = id;
	});

	test("rejects send without a cookie", async () => {
		const res = await postSend("anon", null);
		expect(res.status).toBe(401);
	});

	test("caches only the last CACHE_SIZE messages for newcomers", async () => {
		const ids: string[] = [];
		for (let i = 0; i < CACHE_SIZE + 2; i++) {
			const res = await postSend(`cached-${i}`);
			expect(res.status).toBe(200);
			ids.push(fragmentId(await res.text()));
		}

		const carol = wsClient(await login("carol"));
		const history = await carol.waitFor("history");

		// the newest CACHE_SIZE messages are there...
		for (const id of ids.slice(-CACHE_SIZE)) {
			expect(history.envelope.html).toContain(`data-id="${id}"`);
		}
		// ...and the oldest ones fell out of the cache
		for (const id of ids.slice(0, 2)) {
			expect(history.envelope.html).not.toContain(`data-id="${id}"`);
		}

		bob.ws.close();
		await bob.closed;
		carol.ws.close();
		await carol.closed;
	});
});

describe("file upload", () => {
	let bob: ReturnType<typeof wsClient>;

	// A minimal 8-byte PNG signature — contents don't matter for the server.
	const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

	function postFile(file: File, cookie: string = aliceCookie): Promise<Response> {
		const form = new FormData();
		form.set("file", file);
		return fetch(BASE_URL + "/send", {
			method: "POST",
			headers: { cookie },
			body: form,
		});
	}

	test("uploads an image and broadcasts it", async () => {
		bob = wsClient(await login("bob"));
		await bob.waitFor("users");

		const res = await postFile(new File([pngBytes], "pic.png", { type: "image/png" }));
		expect(res.status).toBe(200);

		const html = await res.text();
		expect(html).toContain("<img");
		expect(html).toContain("data:image/png;base64,");

		const msg = await bob.waitFor("msg");
		expect(msg.envelope.f).toBe("alice");
		expect(msg.envelope.html).toBe(html);
		expect(msg.envelope.html).toContain("<img");
	});

	test("rejects files over the limit and stays alive", async () => {
		const bobMark = bob.log.length;
		// The test server runs with MAX_HTTP_BUFFER_SIZE_MB=1.
		const big = new File([new Uint8Array(1.5 * 1024 * 1024)], "big.png", { type: "image/png" });

		const res = await postFile(big);
		expect(res.status).toBe(413);

		// The server is still alive and serving.
		expect((await fetch(BASE_URL + "/")).status).toBe(200);

		await Bun.sleep(300);
		expect(bob.log.slice(bobMark).some((e) => e.t === "msg")).toBe(false);
	});

	test("puts uploaded files into the history cache", async () => {
		const carol = wsClient(await login("carol"));
		const history = await carol.waitFor("history");
		expect(history.envelope.html).toContain("<img");

		carol.ws.close();
		await carol.closed;
	});

	test("renders audio uploads with a player", async () => {
		const audio = new File([new Uint8Array([1, 2, 3])], "sound.ogg", { type: "audio/ogg" });
		const res = await postFile(audio);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain("<audio controls");

		bob.ws.close();
		await bob.closed;
	});
});