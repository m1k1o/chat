var Chat = {
	ws: null,
	nick: null,

	chat_box: document.getElementById("chat-box"),
	msgs_list: document.getElementById("msgs"),
	typing_list: document.getElementById("typing"),
	users: document.getElementById("users"),
	textarea: document.getElementById("form_input"),

	is_focused: false,
	is_online: false,
	is_typing: false,
	last_nick: null,

	seenIds: new Set(),

	original_title: document.title,
	new_title: "New messages...",

	reconnect_delay: 1000,

	scroll: function(){
		setTimeout(function(){
			Chat.chat_box.scrollTop = Chat.chat_box.scrollHeight;
		}, 0)
	},

	notif: {
		enabled: true,

		toggle: function(){
			return Chat.notif.enabled = !Chat.notif.enabled;
		},

		// Title time-out
		ttout: undefined,

		active: undefined,
		msgs: 0,

		// Beep notification
		beep: undefined,
		beep_create: function(){
			var audiotypes = {
				"mp3": "audio/mpeg",
				"mp4": "audio/mp4",
				"ogg": "audio/ogg",
				"wav": "audio/wav"
			};

			var audios = [
				'static/beep.ogg'
			];

			var audio_element = document.createElement('audio');
			if(audio_element.canPlayType){
				for(var i = 0;i < audios.length;i++){
					var source_element = document.createElement('source');
					source_element.setAttribute('src', audios[i]);
					if(audios[i].match(/\.(\w+)$/i)){
						source_element.setAttribute('type', audiotypes[RegExp.$1]);
					}
					audio_element.appendChild(source_element);
				}

				audio_element.load();
				audio_element.playclip = function(){
					audio_element.pause();
					audio_element.volume = 0.5;
					audio_element.currentTime = 0;
					audio_element.play();
				};

				return audio_element;
			}
		},

		// Create new notification
		create: function(from, message){
			// If is focused, no notification
			if(Chat.is_focused || !Chat.notif.enabled){
				return;
			}

			// Increase number in title
			Chat.notif.msgs++;

			// Create new ttout, if there is not any
			Chat.notif.favicon('blue');
			document.title = '(' + Chat.notif.msgs + ') ' + Chat.new_title;

			if(typeof Chat.notif.ttout === "undefined"){
				Chat.notif.ttout = setInterval(function(){
					if(document.title == Chat.original_title){
						Chat.notif.favicon('blue');
						document.title = '(' + Chat.notif.msgs + ') ' + Chat.new_title;
					} else {
						Chat.notif.favicon('green');
						document.title = Chat.original_title;
					}
				}, 1500);
			}

			// Do beep
			Chat.notif.beep.playclip();

			// If are'nt allowed notifications
			if(Notification.permission !== "granted"){
				Notification.requestPermission();
				return;
			}

			// Clear notification
			Chat.notif.clear();

			// Strip tags
			from = from.replace(/(<([^>]+)>)/ig, "");
			message = message.text?.replace(/(<([^>]+)>)/ig, "");

			// Create new notification
			Chat.notif.active = new Notification(from, {
				icon: 'static/images/favicon-blue.png',
				body: message,
			});

			// On click, focus this window
			Chat.notif.active.onclick = function(){
				parent.focus();
				window.focus();
			};
		},

		// Clear notification
		clear: function(){
			typeof Chat.notif.active === "undefined" || Chat.notif.active.close();
		},

		favicon: function(color){
			var link = document.querySelector("link[rel*='icon']") || document.createElement('link');
			link.type = 'image/x-icon';
			link.rel = 'shortcut icon';
			link.href = 'static/images/favicon-' + color + '.ico';
			document.getElementsByTagName('head')[0].appendChild(link);
		}
	},

	connect: function(){
		// Set green favicon
		Chat.notif.favicon('green');
		Chat.is_online = true;

		document.getElementById('offline').style.display = "none";

		var proto = (location.protocol === "https:" ? "wss://" : "ws://");
		Chat.ws = new WebSocket(proto + location.host + "/ws");

		Chat.ws.onopen = function(){
			// Connection restored — reset backoff
			Chat.reconnect_delay = 1000;
			Chat.is_online = true;

			Chat.msgs_list.innerText = '';
			Chat.typing_list.innerText = '';
			Chat.users.innerText = '';
			Chat.seenIds.clear();
			Chat.last_nick = null;

			document.getElementById('offline').style.display = "none";
			Chat.notif.favicon('green');
		};

		Chat.ws.onclose = function(e){
			Chat.is_online = false;

			// No valid session — back to the login page
			if(e.code === 4401){
				location.replace(location.pathname);
				return;
			}

			document.getElementById('offline').style.display = "block";
			Chat.notif.favicon('red');

			// Reconnect with exponential backoff (1s, 2s, 4s, ... up to 15s)
			setTimeout(Chat.connect, Chat.reconnect_delay);
			Chat.reconnect_delay = Math.min(Chat.reconnect_delay * 2, 15000);
		};

		Chat.ws.onmessage = function(e){
			var r = JSON.parse(e.data);

			switch(r.t){
				case "users":
					Chat.users.innerHTML = r.html;
					break;

				case "history":
					Chat.insertMessage(r.html);
					break;

				case "msg":
					Chat.insertMessage(r.html);
					if(r.f !== Chat.nick){
						Chat.notif.create(r.f, {text: r.text});
					}
					break;

				case "typing":
					Chat.typing_list.innerHTML = r.html;
					break;
			}
		};
	},

	// Вставляет фрагмент(ы) <li> от сервера, дедуплицируя по data-id.
	//
	// #msgs — flex column-reverse: первый DOM-элемент рисуется ВНИЗУ. Поэтому
	// каждый узел добавляется через prepend (insertBefore перед firstChild):
	//
	//   • одиночное сообщение → становится первым ребёнком → оказывается внизу;
	//   • история приходит блоком [старые…новые] (сервер отдаёт кэш по порядку).
	//     Если вставить блок как есть, column-reverse отрисует его наоборот
	//     (старые внизу). Преpending каждого узла по очереди разворачивает DOM
	//     в [новые…старые]: newest = первый ребёнок = низ, oldest = последний =
	//     верх. Итог: старые сверху, новые снизу.
	//
	// Узлы переносятся из <template> (insertBefore двигает живой узел), а не
	// перепарсиваются через insertAdjacentHTML — иначе postProcess работал бы
	// над отсоединённой копией и стилизация (message-from-self, скрытие
	// префикса) не применялась бы.
	insertMessage: function(html){
		var template = document.createElement('template');
		template.innerHTML = html;
		var nodes = Array.prototype.slice.call(template.content.children);
		if(nodes.length === 0){
			return;
		}

		for(var i = 0; i < nodes.length; i++){
			var li = nodes[i];
			var id = li.dataset.id;
			if(typeof id !== "undefined"){
				if(Chat.seenIds.has(id)){
					continue; // уже вставлено (гонка WS-эха и htmx-swap)
				}
				Chat.seenIds.add(id);
			}
			Chat.msgs_list.insertBefore(li, Chat.msgs_list.firstChild);
			Chat.postProcess(li);
		}

		Chat.scroll();
	},

	// Post-process an inserted message: own style + hide prefix for
	// consecutive messages from the same author (like new_msg did)
	postProcess: function(li){
		var f = li.dataset.f;
		var prefix = li.querySelector(".prefix");
		var body = li.querySelector(".body");

		if(f === Chat.nick){
			li.classList.add("message-from-self");
			if(body){
				body.classList.remove("in");
				body.classList.add("out");
			}
		}

		if(!prefix){
			return;
		}

		if(f === Chat.last_nick){
			prefix.style.display = "none";
		} else {
			Chat.last_nick = f;
		}
	},

	// Called from hx-on::after-request on successful htmx send
	onSent: function(){
		Chat.textarea.value = '';
		Chat.textarea.focus();

		if(Chat.is_typing){
			Chat.is_typing = false;
			Chat.ws.send(JSON.stringify({t: "typing", status: false}));
		}

		Chat.scroll();
	},

	update_typing: function(){
		var value = Chat.textarea.value.trim();

		if(Chat.is_typing && value === ""){
			Chat.is_typing = false;
			Chat.ws.send(JSON.stringify({t: "typing", status: false}));
		}

		if(!Chat.is_typing && value !== "" && Chat.is_online){
			Chat.is_typing = true;
			Chat.ws.send(JSON.stringify({t: "typing", status: true}));
		}
	},

	// Отправка одного файла на /send — общий путь для drag&drop и кнопки
	// File. Фрагмент <li> из ответа вставляется через insertMessage, где
	// уже есть дедупликация по data-id против WS-эха.
	sendFile: function(file){
		// Max 10 MB
		if(file.size > 10485760){
			alert("Max size of file is 10MB");
			return;
		}

		var fd = new FormData();
		fd.append("file", file);

		fetch("/send", {
			method: "POST",
			body: fd
		}).then(function(res){
			if(res.status === 413){
				alert("File is too large");
				return;
			}
			return res.text().then(function(html){
				Chat.insertMessage(html);
			});
		});
	},

	// Drag&drop files to /send
	setup_dragdrop: function(){
		var dropZone = document.getElementsByTagName("body")[0];

		// Optional. Show the copy icon when dragging over. Seems to only work for chrome.
		dropZone.addEventListener('dragover', function(e){
			e.stopPropagation();
			e.preventDefault();

			e.dataTransfer.dropEffect = 'copy';
		});

		// Get file data on drop
		dropZone.addEventListener('drop', function(e){
			e.stopPropagation();
			e.preventDefault();

			var files = e.dataTransfer.files; // Array of all files
			for(var i = 0;i < files.length;i++){
				Chat.sendFile(files[i]);
			}
		});
	},

	init: function(){
		Chat.nick = document.body.dataset.nick;
		Chat.original_title = document.title;

		// Create beep object
		Chat.notif.beep = Chat.notif.beep_create();

		// On focus
		window.addEventListener('focus', function(){
			Chat.is_focused = true;

			// If chat is not online, dont care.
			if(!Chat.is_online){
				return;
			}

			// Clear ttout, if there was
			typeof Chat.notif.ttout === "undefined" || clearInterval(Chat.notif.ttout);
			Chat.notif.ttout = undefined;

			// Clear notifications
			Chat.notif.clear();
			Chat.notif.msgs = 0;
			Chat.notif.favicon('green');

			// Set back page title
			document.title = Chat.original_title;
		});

		// On blur
		window.addEventListener('blur', function(){
			Chat.is_focused = false;
		});

		// Enter (without Shift) submits the form
		Chat.textarea.addEventListener('keydown', function(e){
			if(e.key === 'Enter' && !e.shiftKey){
				e.preventDefault();
				this.form.requestSubmit();
			}
		});

		// Check if is user typing
		Chat.textarea.addEventListener('input', Chat.update_typing);

		// Форма htmx сама вставляет фрагмент в #msgs (afterbegin). Сервер
		// ретранслирует то же сообщение по WS всем, включая отправителя, и
		// WS-конверт может прийти раньше HTTP-ответа — тогда фрагмент уже
		// в seenIds, а htmx-копию нужно удалить как дубль.
		document.addEventListener('htmx:afterSwap', function(e){
			if(e.target && e.target.id === 'msgs'){
				var li = e.target.firstElementChild;
				if(li && li.dataset.id){
					if(Chat.seenIds.has(li.dataset.id)){
						li.remove(); // WS уже вставил это сообщение
					} else {
						Chat.seenIds.add(li.dataset.id);
						Chat.postProcess(li);
					}
				}
				Chat.scroll();
			}
		});

		// Кнопка File: открыть системный выбор файлов и отправить выбранные
		// тем же sendFile, что и drag&drop. multiple позволяет выбрать
		// несколько файлов сразу.
		var file_btn = document.getElementById("file_btn");
		var file_input = document.getElementById("file_input");

		file_btn.addEventListener('click', function(){
			file_input.click();
		});

		file_input.addEventListener('change', function(){
			for(var i = 0;i < this.files.length;i++){
				Chat.sendFile(this.files[i]);
			}
			// Сбросить значение, чтобы повторный выбор того же файла
			// снова вызвал change.
			this.value = "";
		});

		Chat.setup_dragdrop();

		Chat.connect();
	}
};
