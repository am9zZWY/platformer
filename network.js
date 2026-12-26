// Each guest has one reliable, ordered channel to the host. Keep the WebSocket
// available in case ICE fails or the direct connection drops during a game.
function link(isHost, sendSignal, onOpen, onClose) {
	let pc, channel, timer;
	let mode = 'connecting';
	const connection = {
		open: false,
		send(data) {
			if (mode === 'direct' && channel.readyState === 'open') {
				try {
					channel.send(JSON.stringify(data));
					return;
				} catch { /* switch to the server below */ }
			}
			if (mode === 'direct') relay();
			if (mode === 'relay') sendSignal({data});
		},
		close() {
			sendSignal({leave: true});
			close();
		},
	};

	function close() {
		if (mode === 'closed') return;
		mode = 'closed';
		clearTimeout(timer);
		connection.open = false;
		pc?.close();
		onClose(connection);
		connection.onclose?.();
	}

	function activate(next) {
		clearTimeout(timer);
		mode = next;
		if (!connection.open) {
			connection.open = true;
			onOpen(connection);
		}
	}

	function relay() {
		if (mode === 'closed' || mode === 'relay') return;
		if (!sendSignal({relay: true})) return close();
		activate('relay');
		pc?.close();
	}

	async function receive(signal) {
		if (mode === 'closed') return;
		if (signal.leave) return close();
		if (signal.relay) return relay();
		if (mode === 'relay') {
			if (signal.data) connection.ondata?.(signal.data);
			return;
		}
		try {
			if (signal.description) {
				await pc.setRemoteDescription(signal.description);
				if (!isHost) await describe();
			} else if (signal.candidate) {
				await pc.addIceCandidate(signal.candidate);
			}
		} catch { relay(); }
	}

	async function describe() {
		await pc.setLocalDescription();
		sendSignal({description: pc.localDescription});
	}

	try {
		timer = setTimeout(relay, 5000);
		pc = new RTCPeerConnection({iceServers: [{urls: 'stun:stun.l.google.com:19302'}]});
		pc.onicecandidate = ({candidate}) => {
			if (candidate) sendSignal({candidate});
		};
		pc.onconnectionstatechange = () => {
			if (['failed', 'disconnected'].includes(pc.connectionState)) relay();
		};
		channel = pc.createDataChannel('game', {negotiated: true, id: 0});
		channel.onopen = () => {
			if (mode === 'connecting') activate('direct');
		};
		channel.onmessage = ({data}) => {
			if (mode === 'direct') connection.ondata?.(JSON.parse(data));
		};
		channel.onclose = channel.onerror = relay;
		if (isHost) describe().catch(relay);
	} catch { queueMicrotask(relay); }

	return {receive, offline() { if (mode !== 'direct') close(); }};
}

// getListing returns what the server shows about this room in the list of public rooms, or null to keep it private
export function openRoom(code, isHost, setStatus, onOpen, getListing) {
	let stopped = false;
	let socket, retry, listed;
	const active = new Set();

	function connect() {
		const url = new URL('/signal/' + (isHost ? 'host/' : 'join/') + code, location.href);
		url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
		const ws = new WebSocket(url);
		socket = ws;
		listed = ''; // the server forgets it together with the room
		const links = new Map();
		let joined = false;
		ws.onmessage = ({data}) => {
			if (stopped) return;
			const {id, ready, join, left, signal} = JSON.parse(data);
			if (ready && isHost) return setStatus('');
			if (left) {
				links.get(id)?.offline();
				links.delete(id);
			} else if (join || ready) {
				const peer = link(isHost, (signal) => {
					if (ws.readyState !== WebSocket.OPEN || !links.has(id)) return false;
					ws.send(JSON.stringify({id, signal}));
					return true;
				}, (connection) => {
					joined = true;
					active.add(connection);
					onOpen(id, connection);
				}, (connection) => {
					active.delete(connection);
					links.delete(id);
					if (!isHost) ws.close();
				});
				links.set(id, peer);
			} else if (signal) links.get(id)?.receive(signal);
		};
		ws.onclose = (event) => {
			for (const peer of links.values()) peer.offline();
			if (stopped || (!isHost && joined)) return;
			if (event.code === 4001 && !active.size) return location.reload();
			setStatus(isHost ? 'Reconnecting room…' : `Room ${code} unavailable. Trying again…`);
			retry = setTimeout(connect, 3000);
		};
	}

	if (!/^[A-Z0-9]{5}$/.test(code)) {
		setStatus('Invalid room code.');
		return () => {};
	}
	if (!isHost) setStatus(`Joining room ${code}…`);
	connect();
	const listTimer = isHost && setInterval(() => {
		const message = JSON.stringify({listing: getListing()});
		if (message === listed || socket.readyState !== WebSocket.OPEN) return;
		socket.send(message);
		listed = message;
	}, 1000);
	function stop() {
		stopped = true;
		clearTimeout(retry);
		clearInterval(listTimer);
		for (const connection of active) connection.close();
		socket.close();
	}
	window.addEventListener('pagehide', stop, {once: true});
	return stop;
}
