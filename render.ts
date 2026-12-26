// Чистые функции серверного рендеринга HTML. Без I/O и состояния.

export interface MessagePayload {
	text?: string;
	type?: string;
	name?: string;
	url?: string;
}

export interface ChatMessage {
	f: string;
	m: MessagePayload;
	id: string;
}

// Whitelist слагов из Emic.db (html/static/scripts/emic.js) —
// только они рендерятся как картинки, произвольные *...* не проходят.
export const EMIC_SLUGS: readonly string[] = [
	"grinning-face",
	"grinning-face-with-smiling-eyes",
	"face-with-tears-of-joy",
	"rolling-on-the-floor-laughing",
	"smiling-face-with-open-mouth",
	"smiling-face-with-open-mouth-and-smiling-eyes",
	"smiling-face-with-open-mouth-and-cold-sweat",
	"smiling-face-with-open-mouth-and-tightly-closed-eyes",
	"winking-face",
	"smiling-face-with-smiling-eyes",
	"face-savouring-delicious-food",
	"smiling-face-with-sunglasses",
	"smiling-face-with-heart-shaped-eyes",
	"face-throwing-a-kiss",
	"kissing-face",
	"kissing-face-with-smiling-eyes",
	"kissing-face-with-closed-eyes",
	"white-smiling-face",
	"slightly-smiling-face",
	"hugging-face",
	"thinking-face",
	"neutral-face",
	"expressionless-face",
	"face-without-mouth",
	"face-with-rolling-eyes",
	"smirking-face",
	"persevering-face",
	"disappointed-but-relieved-face",
	"face-with-open-mouth",
	"zipper-mouth-face",
	"hushed-face",
	"sleepy-face",
	"tired-face",
	"sleeping-face",
	"relieved-face",
	"nerd-face",
	"face-with-stuck-out-tongue",
	"face-with-stuck-out-tongue-and-winking-eye",
	"face-with-stuck-out-tongue-and-tightly-closed-eyes",
	"drooling-face",
	"unamused-face",
	"face-with-cold-sweat",
	"pensive-face",
	"confused-face",
	"upside-down-face",
	"money-mouth-face",
	"astonished-face",
	"white-frowning-face",
	"slightly-frowning-face",
	"confounded-face",
	"disappointed-face",
	"worried-face",
	"face-with-look-of-triumph",
	"crying-face",
	"loudly-crying-face",
	"frowning-face-with-open-mouth",
	"anguished-face",
	"fearful-face",
	"weary-face",
	"grimacing-face",
	"face-with-open-mouth-and-cold-sweat",
	"face-screaming-in-fear",
	"flushed-face",
	"dizzy-face",
	"pouting-face",
	"angry-face",
	"smiling-face-with-halo",
	"face-with-cowboy-hat",
	"clown-face",
	"lying-face",
	"face-with-medical-mask",
	"face-with-thermometer",
	"face-with-head-bandage",
	"nauseated-face",
	"sneezing-face",
	"smiling-face-with-horns",
	"imp",
	"japanese-ogre",
	"japanese-goblin",
	"skull",
	"skull-and-crossbones",
	"ghost",
	"extraterrestrial-alien",
	"alien-monster",
	"robot-face",
	"pile-of-poo",
	"smiling-cat-face-with-open-mouth",
	"grinning-cat-face-with-smiling-eyes",
	"cat-face-with-tears-of-joy",
	"smiling-cat-face-with-heart-shaped-eyes",
	"cat-face-with-wry-smile",
	"kissing-cat-face-with-closed-eyes",
	"weary-cat-face",
	"crying-cat-face",
	"pouting-cat-face",
	"see-no-evil-monkey",
	"hear-no-evil-monkey",
	"speak-no-evil-monkey",
	"heavy-black-heart",
	"avocado",
	"banana",
];

const EMIC_SET = new Set(EMIC_SLUGS);

const EMIC_IMG = (slug: string) =>
	`<img src="static/emic/${slug}.png" width="28px" height="28px" style="vertical-align:middle;">`;

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

// Цепочка regex из Emic.replace() (emic.js), плюс whitelist слагов:
// произвольный *slug* остаётся текстом.
export function replaceEmic(text: string): string {
	let str = " " + text;

	str = str.replace(/\*dog\*/g, '<img src="static/images/dog.png" width="128px" height="128px" style="vertical-align:middle;">');
	str = str.replace(/\*bender\*/g, '<img src="static/images/bender.png" width="128px" height="182px" style="vertical-align:middle;">');

	str = str.replace(/ [O|o]:-?\)+/g, " *smiling-face-with-halo* ");                           // O:)
	str = str.replace(/ \>:-?\)+/g, " *smiling-face-with-horns* ");                             // >:)
	str = str.replace(/ \>:-?\(+/g, " *imp* ");                                                 // >:(
	str = str.replace(/ :-?D+/g, " *grinning-face* ");                                          // :D
	str = str.replace(/ =-?D+/g, " *grinning-face-with-smiling-eyes* ");                        // =D
	str = str.replace(/ :-?\)+/g, " *slightly-smiling-face* ");                                 // :)
	str = str.replace(/☻/g, " *slightly-smiling-face* ");                                       // ☻
	str = str.replace(/ =-?\)+/g, " *smiling-face-with-open-mouth* ");                          // =)
	str = str.replace(/☺/g, " *smiling-face-with-open-mouth* ");                                // ☺
	str = str.replace(/ :-?\(+/g, " *slightly-frowning-face* ");                                // :(
	str = str.replace(/ :-?\/+/g, " *confused-face* ");                                         // :/
	str = str.replace(/ :-?[Ppb]+/g, " *face-with-stuck-out-tongue* ");                         // :P
	str = str.replace(/ ;-?[Ppb]+/g, " *face-with-stuck-out-tongue-and-winking-eye* ");         // ;P
	str = str.replace(/ =-?[Ppb]+/g, " *face-with-stuck-out-tongue-and-tightly-closed-eyes* "); // =P
	str = str.replace(/ ;-?\)+/g, " *winking-face* ");                                          // ;)
	str = str.replace(/ :-?\|+/g, " *neutral-face* ");                                          // :|
	str = str.replace(/ :-?O+/g, " *face-with-open-mouth* ");                                   // :O
	str = str.replace(/ :-?o+/g, " *hushed-face* ");                                            // :o
	str = str.replace(/ :-?\>+/g, " *smiling-face-with-open-mouth-and-tightly-closed-eyes* ");  // :>
	str = str.replace(/ 8-?\)+/g, " *smiling-face-with-sunglasses* ");                          // 8)
	str = str.replace(/ :-?\*+/g, " *kissing-face* ");                                          // :*
	str = str.replace(/ ;-?\*+/g, " *face-throwing-a-kiss* ");                                  // ;*
	str = str.replace(/ <3+/g, " *heavy-black-heart* ");                                        // <3
	str = str.replace(/♥/g, " *heavy-black-heart* ");                                           // ♥
	str = str.replace(/ \^_\^/g, " *smiling-face-with-smiling-eyes* ");                         // ^_^
	str = str.replace(/ -_-/g, " *expressionless-face* ");                                      // -_-
	str = str.replace(/ -\.-/g, " *pensive-face* ");                                            // -.-
	str = str.replace(/ \.[-_]\./g, " *unamused-face* ");                                       // .-.
	str = str.replace(/ :-?c+/g, " *weary-cat-face* ");                                         // :c
	str = str.replace(/ c-?:/g, " *smiling-cat-face-with-open-mouth* ");                        // c:
	str = str.replace(/ :-?3+/g, " *grinning-cat-face-with-smiling-eyes* ");                    // :3
	str = str.replace(/ [Hh]mm[m]+/g, " *thinking-face* ");                                     // Hmmm

	str = str.replace(/\*([a-z0-9-]+)\*/g, (whole, slug: string) =>
		EMIC_SET.has(slug) ? EMIC_IMG(slug) : whole
	);

	return str;
}

export function linkifyText(text: string): string {
	let out = escapeHtml(text);

	out = out.replace(/https?:\/\/[^\s<]+/g, (url) => {
		// Картинка — ссылка с img внутри (как в append_msg старого chat.js)
		if (/\.(png|jpe?g|gifv?)([?#].*)?$/i.test(url)) {
			return `<a href="${url}" target="_blank"><img src="${url}" style="max-width:100%;"></a>`;
		}
		return `<a href="${url}" target="_blank">${url}</a>`;
	});

	return replaceEmic(out);
}

// Контент для <span class="body">: текст, картинка, аудио/видео или файл-ссылка.
export function renderMessageBody(m: MessagePayload): string {
	if (m.type !== undefined) {
		const url = escapeHtml(m.url ?? "");

		if (m.type.match(/image.*/)) {
			return `<img src="${url}" style="max-width:100%;">`;
		}

		const av = m.type.match(/(audio|video).*/);
		if (av) {
			const tag = av[1];
			return `<${tag} controls><source src="${url}" type="${escapeHtml(m.type)}"></${tag}>`;
		}

		const name = escapeHtml(m.name ?? "");
		return `<a href="${url}" download="${name}">${name}</a>`;
	}

	if (m.text !== undefined) {
		return linkifyText(m.text);
	}

	return "";
}

// Полный <li> сообщения: структура 1:1 с new_msg() старого chat.js.
export function renderMessage(msg: ChatMessage): string {
	const from = escapeHtml(msg.f);
	const id = escapeHtml(msg.id);
	return (
		`<li data-f="${from}" data-id="${id}">` +
		`<div id="${id}">` +
		`<span class="prefix">${from}</span>` +
		`<div class="message"><span class="body in">${renderMessageBody(msg.m)}</span></div>` +
		`</div></li>`
	);
}

export function renderUsers(users: readonly string[]): string {
	return users.map((n) => `<li>${escapeHtml(n)}</li>`).join("");
}

export function renderTyping(nicks: readonly string[]): string {
	return nicks
		.map(
			(n) =>
				`<li><span class="prefix">${escapeHtml(n)}</span>` +
				`<div class="message"><span class="body writing">` +
				`<span class="one">&bull;</span><span class="two">&bull;</span><span class="three">&bull;</span>` +
				`</span></div></li>`
		)
		.join("");
}

const HEAD =
	`<!DOCTYPE html>\n<html>\n<head>\n\t<meta charset="utf-8">\n\t<title>Chat</title>\n\n` +
	`<meta content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=0" name="viewport" />\n` +
	`<meta http-equiv="X-UA-Compatible" content="IE=edge,chrome=1" />\n\n` +
	`\t<link href="static/styles/style.css" rel="stylesheet" type="text/css">\n` +
	`\t<link href="static/styles/dark.css" rel="stylesheet" type="text/css">\n</head>\n`;

// Falling snow (https://www.kirupa.com/html5/the_falling_snow_effect.htm),
// self-hosted in html/static/scripts/falling-snow.js; data-* attributes configure it.
const SNOW_SCRIPT =
	`\t<script src="static/scripts/falling-snow.js" data-count="60" data-button="true" defer></script>\n`;

export function renderChatPage(nick: string): string {
	return (
		HEAD +
		`<body data-nick="${escapeHtml(nick)}">\n` +
		`\t<div class="chat">\n` +
		`\t\t<div id="chat-box" class="chat-box">\n` +
		`\t\t\t<div id="offline" style="display:none;"><span class="big">Server is offline.</span><br />Sorry for that.</div>\n` +
		`\t\t\t<ul id="msgs" class="msgs"></ul>\n` +
		`\t\t\t<ul id="typing" class="msgs"></ul>\n` +
		`\t\t</div>\n` +
		`\t\t<div class="chat-form">\n` +
		`\t\t\t<ul id="emic" style="display:none;"></ul>\n` +
		`\t\t\t<button id="emic_btn">\n` +
		`\t\t\t\t<img src="static/emic/white-smiling-face.png" width="20px" height="20px" title="White Smiling Face">\n` +
		`\t\t\t</button>\n` +
		`\t\t\t<form hx-post="/send" hx-target="#msgs" hx-swap="afterbegin" hx-on::after-request="if(event.detail.successful)Chat.onSent()">\n` +
		`\t\t\t\t<textarea id="form_input" name="text" class="form-control" placeholder="Type something ..." rows="1"></textarea>\n` +
		`\t\t\t\t<button type="submit" id="send">Send</button>\n` +
		// Кнопка File: открывает скрытый file-инпут и отправляет выбранные
		// файлы тем же путём /send, что и drag&drop (см. Chat.sendFile в
		// chat.js). У инпута нет name — в текстовую форму он не попадает.
		`\t\t\t\t<button type="button" id="file_btn" title="Send a file">File</button>\n` +
		`\t\t\t\t<input type="file" id="file_input" multiple style="display:none;">\n` +
		// #users держим внутри формы на одной строке с #send, как в исходном
		// index.html: #emic_btn позиционируется абсолютно относительно .chat-form
		// (bottom: 40px), поэтому высота формы должна совпадать с оригинальной
		// (строка textarea + строка send/users). Отдельная строка под формой
		// добавляла ~20px и съезжала кнопку и панель смайликов.
		`\t\t\t\t<ul id="users"></ul>\n` +
		`\t\t\t</form>\n` +
		`\t\t</div>\n` +
		`\t</div>\n\n` +
		`\t<script type="text/javascript" src="static/scripts/htmx.min.js"></script>\n` +
		`\t<script type="text/javascript" src="static/scripts/emic.js"></script>\n` +
		`\t<script type="text/javascript" src="static/scripts/chat.js"></script>\n` +
		`\t<script type="text/javascript">\n\t\tEmic.init();\n\t\tChat.init();\n\t</script>\n` +
		SNOW_SCRIPT +
		`</body>\n</html>\n`
	);
}

export function renderLoginPage(opts: { nick?: string; error?: string }): string {
	const nick = escapeHtml(opts.nick ?? "");
	const error =
		opts.error !== undefined
			? `\n\t\t<p class="login-error">${escapeHtml(opts.error)}</p>`
			: "";

	return (
		HEAD +
		`<body>\n` +
		`\t<div class="login">\n` +
		// Логин — полная навигация (обычная POST-форма), а не htmx-swap: htmx
		// вставляет скрипты swap-контента через insertBefore, из-за чего инлайн-
		// скрипт выполняется раньше загруженных emic.js/chat.js и Chat.init()
		// падает с ReferenceError.
		`\t\t<form method="post" action="/login">${error}\n` +
		`\t\t\t<input name="nick" value="${nick}" placeholder="Your nick:">\n` +
		`\t\t\t<button type="submit">Join</button>\n` +
		`\t\t</form>\n` +
		`\t</div>\n` +
		SNOW_SCRIPT +
		`</body>\n</html>\n`
	);
}