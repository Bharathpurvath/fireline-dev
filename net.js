// Fireline netcode: host-authoritative star over WebRTC data channels.
//
// There is no game server. The host runs the existing simulation and is the only authority;
// guests send their input and receive snapshots back. Signaling uses PeerJS Cloud, which is
// free and needs no account, so the whole thing still runs from static hosting.
//
// The room code IS the host's peer id. That means a guest who types the code can reach the
// host with no directory in between, and it also means two hosts cannot hold the same code:
// the broker refuses a duplicate id, and host() simply picks another code when that happens.

const PREFIX = 'fln2-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1: easier to read aloud

export function randomCode(n = 4) {
  const buf = new Uint8Array(n);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
  else for (let i = 0; i < n; i++) buf[i] = Math.floor(Math.random() * 256);
  let s = '';
  for (let i = 0; i < n; i++) s += ALPHABET[buf[i] % ALPHABET.length];
  return s;
}

export function normaliseCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

// onEvent(kind, payload):
//   'host-ready' {code}        the room exists and the code is live
//   'guest-joined' {id}        a guest finished connecting (host side)
//   'guest-left' {id}
//   'data' {id, msg}           a message from a peer
//   'connected'                guest side: the channel to the host is open
//   'error' {code, message}    something failed; code is a short reason string
export function createNet(onEvent) {
  let peer = null;
  let isHost = false;
  let code = null;
  const conns = new Map();
  let destroyed = false;

  function destroy() {
    destroyed = true;
    try { if (peer) peer.destroy(); } catch (e) { /* already gone */ }
    conns.clear();
  }

  function host(tries = 0) {
    if (!window.Peer) { onEvent('error', { code: 'no-peerjs', message: 'Peer library did not load.' }); return; }
    isHost = true;
    code = randomCode(4);
    peer = new window.Peer(PREFIX + code, { debug: 0 });

    peer.on('open', () => { if (!destroyed) onEvent('host-ready', { code: code }); });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        conns.set(conn.peer, conn);
        onEvent('guest-joined', { id: conn.peer });
      });
      conn.on('data', (msg) => onEvent('data', { id: conn.peer, msg: msg }));
      conn.on('close', () => { conns.delete(conn.peer); onEvent('guest-left', { id: conn.peer }); });
      conn.on('error', () => { conns.delete(conn.peer); onEvent('guest-left', { id: conn.peer }); });
    });

    // a backgrounded tab can lose the broker socket; re-register so the room keeps working
    peer.on('disconnected', () => {
      if (destroyed) return;
      try { peer.reconnect(); } catch (e) { /* the error handler below reports it */ }
    });

    peer.on('error', (err) => {
      const type = err && err.type;
      if ((type === 'network' || type === 'server-error') && !destroyed) {
        setTimeout(() => { try { peer.reconnect(); } catch (e) { /* ignore */ } }, 1200);
        return;
      }
      if (type === 'unavailable-id' && tries < 6) {
        // that code is already a live room: pick another and try again
        try { peer.destroy(); } catch (e) { /* ignore */ }
        host(tries + 1);
        return;
      }
      onEvent('error', { code: type || 'peer-error', message: (err && err.message) || 'Connection failed.' });
    });
  }

  function join(rawCode) {
    if (!window.Peer) { onEvent('error', { code: 'no-peerjs', message: 'Peer library did not load.' }); return; }
    isHost = false;
    code = normaliseCode(rawCode);
    if (code.length !== 4) { onEvent('error', { code: 'bad-code', message: 'Room codes are four characters.' }); return; }
    peer = new window.Peer(null, { debug: 0 });
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code, { reliable: true });
      conn.on('open', () => {
        conns.set(conn.peer, conn);
        onEvent('connected', { id: conn.peer });
      });
      conn.on('data', (msg) => onEvent('data', { id: conn.peer, msg: msg }));
      conn.on('close', () => onEvent('guest-left', { id: conn.peer }));
      conn.on('error', () => onEvent('error', { code: 'channel-error', message: 'The channel to the host failed. Same wifi on both phones is the most reliable.' }));
    });
    peer.on('disconnected', () => {
      if (destroyed) return;
      try { peer.reconnect(); } catch (e) { /* ignore */ }
    });
    peer.on('error', (err) => {
      const type = err && err.type;
      if ((type === 'network' || type === 'server-error') && !destroyed) return;
      onEvent('error', {
        code: type || 'peer-error',
        message: type === 'peer-unavailable' ? 'No room with that code.' : ((err && err.message) || 'Could not reach the room.'),
      });
    });
  }

  function send(id, msg) {
    const conn = conns.get(id);
    if (conn && conn.open) { try { conn.send(msg); } catch (e) { /* dropped, next snapshot will catch up */ } }
  }

  function broadcast(msg) {
    for (const conn of conns.values()) {
      if (conn.open) { try { conn.send(msg); } catch (e) { /* dropped */ } }
    }
  }

  return {
    host, join, send, broadcast, destroy,
    get peer() { return peer; },
    get code() { return code; },
    get isHost() { return isHost; },
    get peerCount() { return conns.size; },
    ids() { return Array.from(conns.keys()); },
  };
}
