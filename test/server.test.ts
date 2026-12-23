/**
 * End-to-end tests: boots the real server (Bun.serve) and exercises
 * static files, login over htmx-style POST and (later tasks) the native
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
		cmd: ["bun", "server.ts", String(PORT)],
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

/** Log in via POST /login and return the raw cookie pair ("nick=alice"). */
async function login(nick: string): Promise<string> {
	const res = await fetch(BASE_URL + "/login", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ nick }),
	});
	const setCookie = res.headers.get("set-cookie");
	if (!setCookie) throw new Error(`POST /login "${nick}" did not set a cookie.`);
	return setCookie.split(";")[0];
}

function cookieHeader(nick: string): string {
	return `nick=${encodeURIComponent(nick)}`;
}

beforeAll(async () => {
	serverProcess = startServer();
	await waitForServer();
});

afterAll(() => {
	serverProcess?.kill();
});

describe("static files", () => {
	test("serves the chat page on root", async () => {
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

describe("login", () => {
	test("anonymous root shows only the login form", async () => {
		const res = await fetch(BASE_URL + "/");
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain('hx-post="/login"');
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

	test("accepts a fresh nick and sets the cookie", async () => {
		const res = await fetch(BASE_URL + "/login", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ nick: "alice" }),
		});
		expect(res.status).toBe(200);

		const html = await res.text();
		expect(html).toContain('data-nick="alice"');
		expect(html).toContain('hx-post="/send"');

		const setCookie = res.headers.get("set-cookie") ?? "";
		expect(setCookie).toContain("nick=alice");
		expect(setCookie).toContain("HttpOnly");
		expect(setCookie).toContain("SameSite=Lax");
	});

	test("rejects a nick that is already in chat", async () => {
		const res = await fetch(BASE_URL + "/login", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ nick: " alice " }),
		});
		expect(res.status).toBe(200);
		expect(await res.text()).toContain("This nick is already in chat.");
	});

	test("root with a cookie shows the chat page", async () => {
		const res = await fetch(BASE_URL + "/", { headers: { cookie: cookieHeader("alice") } });
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain('data-nick="alice"');
		expect(html).toContain('hx-post="/send"');
	});
});