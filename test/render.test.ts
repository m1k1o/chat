import { describe, expect, test } from "bun:test";
import {
	EMIC_SLUGS,
	escapeHtml,
	linkifyText,
	replaceEmic,
	renderChatPage,
	renderLoginPage,
	renderMessage,
	renderMessageBody,
	renderTyping,
	renderUsers,
} from "../render.ts";

describe("escapeHtml", () => {
	test("escapes angle brackets", () => {
		const out = escapeHtml("<script>alert(1)</script>");
		expect(out).not.toContain("<");
		expect(out).not.toContain(">");
		expect(out).toContain("&lt;script&gt;");
	});

	test("escapes double and single quotes", () => {
		expect(escapeHtml('say "hi"')).toContain("&quot;");
		expect(escapeHtml("it's")).toContain("&#39;");
	});

	test("escapes ampersand first so entities are not double-encoded", () => {
		expect(escapeHtml("&<")).toBe("&amp;&lt;");
		expect(escapeHtml("&amp;")).toBe("&amp;amp;");
	});
});

describe("replaceEmic", () => {
	test("replaces :D with the grinning-face image", () => {
		expect(replaceEmic("hello :D")).toContain('src="static/emic/grinning-face.png"');
	});

	test("replaces the special dog and bender images", () => {
		expect(replaceEmic("*dog*")).toContain("static/images/dog.png");
		expect(replaceEmic("*bender*")).toContain("static/images/bender.png");
	});

	test("replaces unicode smileys", () => {
		expect(replaceEmic("☺")).toContain("static/emic/smiling-face-with-open-mouth.png");
		expect(replaceEmic("♥")).toContain("static/emic/heavy-black-heart.png");
	});

	test("renders a whitelisted slug used directly", () => {
		expect(replaceEmic("*pile-of-poo*")).toContain("static/emic/pile-of-poo.png");
	});

	test("does not render slugs outside the whitelist", () => {
		const out = replaceEmic("*unknown-thing*");
		expect(out).not.toContain("<img");
	});

	test("covers the full emic db", () => {
		expect(EMIC_SLUGS).toContain("grinning-face");
		expect(EMIC_SLUGS).toContain("banana");
		expect(EMIC_SLUGS.length).toBeGreaterThan(90);
	});
});

describe("linkifyText", () => {
	test("links a bare url", () => {
		const out = linkifyText("see https://example.com ok");
		expect(out).toContain('<a href="https://example.com" target="_blank">');
		expect(out).toContain(">https://example.com</a>");
	});

	test("wraps image urls in an img tag inside the link", () => {
		const out = linkifyText("look https://example.com/a.png");
		expect(out).toContain("<a");
		expect(out).toContain('href="https://example.com/a.png"');
		expect(out).toContain("<img");
		expect(out).toContain('src="https://example.com/a.png"');
	});

	test("escapes html in the text", () => {
		const out = linkifyText("<img onerror=alert(1)>");
		expect(out).not.toContain("<img onerror");
		expect(out).toContain("&lt;img");
	});

	test("applies emic replacement", () => {
		expect(linkifyText(":D")).toContain('src="static/emic/grinning-face.png"');
	});
});

describe("renderMessageBody", () => {
	test("renders plain text through linkify", () => {
		expect(renderMessageBody({ text: "hi" })).toContain("hi");
	});

	test("renders images", () => {
		const out = renderMessageBody({ type: "image/png", url: "data:image/png;base64,AAA" });
		expect(out).toContain("<img");
		expect(out).toContain('src="data:image/png;base64,AAA"');
	});

	test("renders audio with a source tag", () => {
		const out = renderMessageBody({ type: "audio/ogg", url: "U", name: "N" });
		expect(out).toContain("<audio controls");
		expect(out).toContain("<source");
	});

	test("renders video with a source tag", () => {
		const out = renderMessageBody({ type: "video/mp4", url: "V" });
		expect(out).toContain("<video controls");
		expect(out).toContain("<source");
	});

	test("renders other files as download links", () => {
		const out = renderMessageBody({ type: "application/pdf", url: "U", name: "P.pdf" });
		expect(out).toContain("<a");
		expect(out).toContain('download="P.pdf"');
	});

	test("escapes quotes in file names", () => {
		const out = renderMessageBody({ type: "application/pdf", url: "U", name: 'a"b.pdf' });
		expect(out).not.toContain('"a"b.pdf"');
		expect(out).toContain("a&quot;b.pdf");
	});
});

describe("renderMessage", () => {
	const msg = { f: 'a"><script>x</script>', m: { text: "t" }, id: "msg_1" };

	test("escapes the nick in attributes and content", () => {
		const out = renderMessage(msg);
		expect(out).toContain("data-f=");
		expect(out).not.toContain('data-f="a"');
		expect(out).not.toContain("<script>");
	});

	test("carries the id into data-id and the inner div", () => {
		const out = renderMessage(msg);
		expect(out).toContain('data-id="msg_1"');
		expect(out).toContain('<div id="msg_1">');
	});

	test("repeats the message DOM structure 1:1", () => {
		const out = renderMessage(msg);
		expect(out).toContain('<span class="prefix">');
		expect(out).toContain('<span class="body in">');
		expect(out.startsWith("<li")).toBe(true);
		expect(out.trimEnd().endsWith("</li>")).toBe(true);
	});

	test("linkifies text with a url", () => {
		const out = renderMessage({ f: "bob", m: { text: "see https://x.ru" }, id: "msg_2" });
		expect(out).toContain("<a");
	});
});

describe("renderUsers", () => {
	test("renders one li per user, escaped", () => {
		const out = renderUsers(["a<b", "bob"]);
		expect((out.match(/<li>/g) ?? []).length).toBe(2);
		expect(out).toContain("<li>a&lt;b</li>");
		expect(out).toContain("<li>bob</li>");
	});
});

describe("renderTyping", () => {
	test("renders the typing indicator 1:1 with typing.create", () => {
		const out = renderTyping(["bob"]);
		expect(out).toContain('<span class="prefix">bob</span>');
		expect(out).toContain('class="body writing"');
		expect(out).toContain('<span class="one">&bull;</span>');
		expect(out).toContain('<span class="two">&bull;</span>');
		expect(out).toContain('<span class="three">&bull;</span>');
	});

	test("renders nothing for an empty list", () => {
		expect(renderTyping([])).toBe("");
	});
});

describe("renderLoginPage", () => {
	test("renders a plain POST login form with the nick value", () => {
		const out = renderLoginPage({ nick: "n", error: "E" });
		// Логин — полная навигация, а не htmx-swap: инлайн-скрипты в
		// swap-контенте выполняются раньше загруженных скриптов.
		expect(out).toContain('method="post" action="/login"');
		expect(out).not.toContain("hx-post");
		expect(out).not.toContain("htmx.min.js");
		expect(out).toContain('value="n"');
		expect(out).toContain("E");
		expect(out).toContain("<title>Chat</title>");
	});

	test("omits the error block without an error", () => {
		const out = renderLoginPage({});
		expect(out).not.toContain("login-error");
	});
});

describe("renderChatPage", () => {
	const page = renderChatPage("alice");

	test("puts the nick on the body tag", () => {
		expect(page).toContain('<body data-nick="alice"');
	});

	test("has all required containers and ids", () => {
		expect(page).toContain('id="msgs"');
		expect(page).toContain('id="typing"');
		expect(page).toContain('id="users"');
	});

	test("has the htmx send form", () => {
		expect(page).toContain('hx-post="/send"');
		expect(page).toContain('hx-target="#msgs"');
		expect(page).toContain('hx-swap="afterbegin"');
		expect(page).toContain('name="text"');
	});

	test("has a File button next to the send button", () => {
		expect(page).toMatch(/<button type="button" id="file_btn"[^>]*>File<\/button>/);
	});

	test("has a hidden file input for the File button", () => {
		// multiple — выбор нескольких файлов; без name — инпут не участвует
		// в urlencoded-отправке текстовой формы.
		expect(page).toMatch(/<input type="file" id="file_input" multiple[^>]*style="display:none;"/);
	});

	test("loads htmx, emic and chat scripts", () => {
		expect(page).toContain("htmx.min.js");
		expect(page).toContain("emic.js");
		expect(page).toContain("chat.js");
		expect(page).toContain("<title>Chat</title>");
	});
});