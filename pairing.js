const $ = id => document.getElementById(id);
const dialog = $('pairing');

// Include candidates in the QR itself. A Wi-Fi network without internet may
// still report online, so never wait indefinitely for STUN.
async function describe(pc, id) {
	await pc.setLocalDescription();
	if (pc.iceGatheringState !== 'complete') {
		await new Promise(resolve => {
			const timeout = setTimeout(resolve, 2000);
			pc.onicegatheringstatechange = () => {
				if (pc.iceGatheringState !== 'complete') return;
				clearTimeout(timeout);
				resolve();
			};
		});
	}
	const {type, sdp} = pc.localDescription;
	if (!sdp.includes('a=candidate:')) throw Error('No local address found. Check your Wi-Fi.');
	const stream = new Blob([sdp]).stream().pipeThrough(new CompressionStream('deflate'));
	const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
	return ['PJ1', type, id, btoa(String.fromCharCode(...bytes))].join('.');
}

async function decode(text, expectedId) {
	const [version, type, id, data] = text.trim().split('.');
	if (version !== 'PJ1' || type !== (expectedId ? 'answer' : 'offer') ||
		!/^[a-f0-9]{24}$/.test(id) || (expectedId && expectedId !== id) || data.length > 3000)
		throw Error('Scan the matching offline code.');
	const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
	let sdp = '';
	const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
	while (true) {
		const {value, done} = await reader.read();
		if (done) break;
		sdp += value;
		if (sdp.length > 16384) throw Error('Code too large.');
	}
	return {id, description: {type, sdp}};
}

function readQR(source, width, height) {
	const canvas = document.createElement('canvas');
	const scale = Math.min(1, 1200 / Math.max(width, height));
	canvas.width = width * scale;
	canvas.height = height * scale;
	const ctx = canvas.getContext('2d');
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
	const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
	return jsQR(image.data, image.width, image.height, {inversionAttempts: 'dontInvert'})?.data;
}

export function pair(host, connected) {
	dialog.showModal();
	const video = $('preview');
	function onHide() {
		stopCamera();
		pc.close();
	}
	let pc, id, timer, scanTimer, busy = false, done = false;
	const help = text => $('pairHelp').textContent = text;
	function error(text) {
		$('pairError').hidden = !text;
		$('pairError').textContent = text;
	}
	function stopCamera() {
		clearTimeout(scanTimer);
		video.srcObject?.getTracks().forEach(track => track.stop());
		video.srcObject = null;
		video.hidden = true;
		$('scan').disabled = false;
	}
	function finish() {
		done = true;
		clearTimeout(timer);
		stopCamera();
		dialog.close();
	}
	function fail(message) {
		if (done) return;
		done = true;
		clearTimeout(timer);
		stopCamera();
		window.removeEventListener('pagehide', onHide);
		pc?.close();
		$('scanActions').hidden = $('manual').hidden = $('pairQR').hidden = true;
		help('Cancel and try a fresh invite.');
		error(message);
	}
	dialog.oncancel = $('cancelPair').onclick = () => {
		finish();
		window.removeEventListener('pagehide', onHide);
		pc?.close();
	};
	$('manual').open = false;
	$('incoming').value = $('outgoing').value = '';
	$('pairQR').hidden = $('outgoing').hidden = true;
	$('scanActions').hidden = $('manual').hidden = host;
	$('incoming').hidden = $('applyCode').hidden = false;
	$('scan').textContent = host ? 'Scan reply' : 'Scan with camera';
	error('');
	help(host ? 'Preparing invite…' : 'On the same Wi-Fi, scan the host’s offline invite.');

	async function showQR() {
		const code = await describe(pc, id);
		if (done) return;
		$('outgoing').value = code;
		$('outgoing').hidden = $('manual').hidden = false;
		$('scanActions').hidden = $('incoming').hidden = $('applyCode').hidden = !host;
		help(host ? 'On the same Wi-Fi, have one player tap Scan invite. Then scan their reply.'
			: 'Show this reply to the host. Keep this screen open until connected.');
		try {
			const qr = qrcode(0, 'L');
			qr.addData(code);
			qr.make();
			// Keep module edges on whole pixels, even on small phone screens.
			const modules = qr.getModuleCount() + 8;
			const available = Math.min(dialog.clientWidth - 36, innerHeight * 0.55);
			const size = Math.max(2, Math.floor(available / modules)) * modules;
			$('pairQR').style.width = size + 'px';
			$('pairQR').src = qr.createDataURL(6, 24);
			$('pairQR').hidden = false;
		} catch { $('manual').open = true; }
	}

	async function apply(text) {
		if (done || busy) return;
		busy = true;
		stopCamera();
		error('');
		try {
			const remote = await decode(text, id);
			if (done) return;
			await pc.setRemoteDescription(remote.description);
			id = remote.id;
		} catch {
			busy = false;
			if (!done) {
				$('pairQR').hidden = !host;
				error('Invalid or mismatched code. Try scanning again.');
			}
			return;
		}
		if (done) return;
		$('manual').open = false;
		$('pairQR').hidden = $('manual').hidden = $('scanActions').hidden = true;
		help(host ? 'Connecting…' : 'Preparing reply…');
		if (host) {
			clearTimeout(timer);
			timer = setTimeout(() => fail('Could not connect. Check that Wi-Fi allows nearby devices to communicate.'), 15000);
		} else {
			try { await showQR(); } catch { fail('Could not create a reply.'); }
		}
	}
	$('applyCode').onclick = () => apply($('incoming').value);
	$('outgoing').onclick = () => $('outgoing').select();
	$('photo').onclick = () => $('imageFile').click();
	$('imageFile').onchange = async event => {
		const file = event.target.files[0];
		event.target.value = '';
		if (!file) return;
		try {
			const image = await createImageBitmap(file);
			const code = readQR(image, image.width, image.height);
			image.close();
			if (code) return apply(code);
		} catch { /* unreadable image */ }
		if (!done) error('No QR found. Try a clearer photo.');
	};
	$('scan').onclick = async () => {
		error('');
		$('scan').disabled = true;
		try {
			const stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}});
			if (done || busy) return stream.getTracks().forEach(track => track.stop());
			video.srcObject = stream;
			video.hidden = false;
			$('pairQR').hidden = true;
			await video.play();
			function scan() {
				if (!video.srcObject || done || busy) return;
				const code = readQR(video, video.videoWidth, video.videoHeight);
				if (code) return apply(code);
				scanTimer = setTimeout(scan, 180);
			}
			scan();
		} catch {
			if (done || busy) return;
			stopCamera();
			error('Camera unavailable. Use a photo or paste a code.');
		}
	};

	try {
		const localOnly = $('localOnly').checked || !navigator.onLine;
		const iceServers = localOnly ? [] : [{urls: 'stun:stun.l.google.com:19302'}];
		pc = new RTCPeerConnection({iceServers});
		const channel = pc.createDataChannel('game', {negotiated: true, id: 0});
		const connection = {
			get open() { return channel.readyState === 'open'; },
			send(data) { if (this.open) channel.send(JSON.stringify(data)); },
			close() { pc.close(); },
		};
		channel.onopen = () => {
			if (done) return;
			finish();
			connected(id, connection);
		};
		channel.onmessage = event => connection.ondata?.(JSON.parse(event.data));
		channel.onclose = () => {
			window.removeEventListener('pagehide', onHide);
			pc.close();
			connection.onclose?.();
			fail('Connection closed.');
		};
		pc.onconnectionstatechange = () => {
			if (pc.connectionState === 'failed') {
				fail('Could not connect. Check that Wi-Fi allows nearby devices to communicate.');
				channel.close();
			}
		};
		window.addEventListener('pagehide', onHide, {once: true});
		timer = setTimeout(() => fail('Pairing expired.'), 120000);
		if (host) {
			id = Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('');
			showQR().catch(() => fail('Could not create an invite. Check your Wi-Fi.'));
		}
	} catch { fail('This browser cannot create a direct connection.'); }
}
