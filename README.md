# chat

Simple plug & play real-time TypeScript chat implemented using htmx forms and a native WebSocket, running on [Bun](https://bun.com).

Where simplicity meets usability:

* No user accounts - just enter nickname and join.
* No history saved by default - only logged-in users can see recent history.
* No configuration.
* Only one room - you can't create any other rooms or write PM to others.
* Files sharing is possible - without storing any data on server.
* Emojis - just a few of them.

![screenshot](https://raw.githubusercontent.com/m1k1o/chat/master/screenshot.png)

## docker

```sh
docker run -d \
	--name chat \
	-p 80:80 \
	m1k1o/chat:latest
```

## docker-compose

```yml
services:
  chat:
    image: m1k1o/chat:latest
    restart: unless-stopped
    ports:
      - 80:80
    environment:
      CACHE_SIZE: 50 # optional: message count stored. Defaults to zero.
 ```

The image ships with a built-in `HEALTHCHECK`, no extra tooling is required.

## Configuration

All of these are optional:

| Variable | Default | Description |
| --- | --- | --- |
| `CACHE_SIZE` | `0` | Number of recent messages stored on the server. |
| `MAX_HTTP_BUFFER_SIZE_MB` | `10` | Maximum size of an uploaded file in megabytes. |
| `TYPING_TIMEOUT_MS` | `5000` | How long a typing indicator stays visible after the last keystroke. |
| `PORT` | `8090` | Port the server listens on (ignored when a port argument is passed). |

### Cache

`CACHE_SIZE` determines the number of messages stored on the server. When new users join (or reconnect), that cache is sent to give a brief history. This defaults to zero, but can be set as an environment variable.

If you're not running in a docker container, you can make a `.env` file in the project root with `CACHE_SIZE=50` in - Bun loads `.env` files automatically.

Note: This cache will be text or images so be mindful not to set it too high as it could be n images sent to every new user.

## How to install

Requirements: [bun](https://bun.com) >= 1

1. Clone this repository.
	- `git clone https://github.com/m1k1o/chat .`
2. No runtime dependencies to install - the server only uses Bun built-ins (htmx is vendored in `html/static/scripts/`).
3. Run server (default port is `8090`).
	- `bun start [custom_port]`
4. Done, visit your chat in browser.

## Development

The server is written in TypeScript and runs natively on Bun - no build step is needed.

- `bun run dev` - run with hot reload.
- `bun run typecheck` - type-check with `tsc`.
- `bun test` - run the end-to-end test suite.