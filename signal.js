// Route introductions and fallback traffic only between a guest and its host.
const rooms = new Map();
const files = new Set(['/index.html', '/game.js', '/sim.js', '/network.js', '/pairing.js', '/art.js',
	'/node_modules/jsqr/dist/jsQR.js', '/node_modules/qrcode-generator/dist/qrcode.js',
	'/node_modules/@fontsource/jersey-10/files/jersey-10-latin-400-normal.woff2',
	'/node_modules/@fontsource/pixelify-sans/files/pixelify-sans-latin-700-normal.woff2']);

const server = Bun.serve({
	hostname: '0.0.0.0',
	port: process.env.PORT ?? 3000,
	tls: process.env.CERT && {cert: Bun.file(process.env.CERT), key: Bun.file(process.env.KEY)},
	fetch(request, server) {
		const url = new URL(request.url);
		const path = url.pathname === '/' ? '/index.html' : url.pathname;
		if (files.has(path)) return new Response(Bun.file(import.meta.dir + path));

		// ponytail: the ten oldest are enough at home, add paging or a search when there are more
		if (path === '/rooms') {
			const listed = [...rooms].filter(([, room]) => room.listing).slice(0, 10);
			return Response.json(listed.map(([code, room]) => ({code, ...room.listing})), {headers: {'Cache-Control': 'no-store'}});
		}

		const match = path.match(/^\/signal\/(host|join)\/([A-Z0-9]{5})$/);
		if (!match) return new Response('Not found', {status: 404});
		if (!['http://' + url.host, 'https://' + url.host].includes(request.headers.get('Origin')))
			return new Response('Forbidden', {status: 403});
		const [, role, code] = match;
		const id = role === 'host' ? null : crypto.randomUUID();
		if (!server.upgrade(request, {data: {code, id}})) return new Response('Expected WebSocket', {status: 400});
	},
	websocket: {
		maxPayloadLength: 16384,
		open(socket) {
			const {code, id} = socket.data;
			let room = rooms.get(code);
			if (!id) {
				if (room) return socket.close(4001, 'Code taken');
				room = {host: socket, guests: new Map()};
				rooms.set(code, room);
			} else {
				if (!room) return socket.close(4004, 'Room unavailable');
				if (room.guests.size >= 16) return socket.close(4008, 'Busy');
				room.guests.set(id, socket);
				room.host.send(JSON.stringify({id, join: true}));
			}
			socket.data.room = room;
			socket.send(JSON.stringify({ready: true, id}));
		},
		message(socket, raw) {
			const {room, id} = socket.data;
			if (!room) return;
			let message;
			try { message = JSON.parse(raw); } catch { return; }
			if (!id && message?.listing !== undefined) {
				const {name, players} = message.listing ?? {};
				room.listing = message.listing && {
					name: typeof name === 'string' ? name.trim().slice(0, 12) : '',
					players: Number.isInteger(players) ? players : 1,
				};
				return;
			}
			if (!message?.signal) return;
			const target = id ? room.host : room.guests.get(message.id);
			target?.send(JSON.stringify({id: id ?? message.id, signal: message.signal}));
		},
		close(socket) {
			const {room, code, id} = socket.data;
			if (!room) return;
			if (id) {
				room.guests.delete(id);
				room.host.send(JSON.stringify({id, left: true}));
			} else {
				rooms.delete(code);
				for (const guest of room.guests.values()) guest.close(4004, 'Host left');
			}
		},
	},
});
console.log('Platform Jumper on port', server.port);
