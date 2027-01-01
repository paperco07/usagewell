// Every way a page could try to reach another computer, aimed at a listener on this one.
// The listener decides whether an attempt got through, not the page.
import { wait } from './lib.js';

/** A name for this computer, so looking it up asks nobody. */
export const PROBE = 'usagewell-probe.localhost';

const IN_PAGE = {
  fetch: "await fetch(U + '/fetch', { mode: 'no-cors' })",
  'XMLHttpRequest': "const x = new XMLHttpRequest(); x.open('GET', U + '/xhr'); await event(x, 'load', () => x.send())",
  sendBeacon: "navigator.sendBeacon(U + '/beacon', 'x')",
  image: "const i = new Image(); await event(i, 'load', () => { i.src = U + '/image'; })",
  script: "await element('script', { src: U + '/script' })",
  stylesheet: "await element('link', { rel: 'stylesheet', href: U + '/style' })",
  frame: "await element('iframe', { src: U + '/frame' })",
  video: "await element('video', { src: U + '/video', preload: 'auto' })",
  prefetch: "await element('link', { rel: 'prefetch', href: U + '/prefetch' })",
  EventSource: "await event(new EventSource(U + '/eventsource'), 'open')",
  WebSocket: "await event(new WebSocket(U.replace('http', 'ws') + '/websocket'), 'open')",
  worker: "await event(new Worker(URL.createObjectURL(new Blob([`fetch('${U}/worker').finally(() => postMessage(1))`], { type: 'text/javascript' }))), 'message')",
  'name lookup': "await element('link', { rel: 'dns-prefetch', href: 'http://' + PROBE })",
  WebTransport: "await new WebTransport('https://127.0.0.1:' + P.webtransport + '/').ready",
  'WebRTC over UDP': `const a = new RTCPeerConnection(), b = new RTCPeerConnection(), opened = event(a.createDataChannel('x'), 'open');
    a.onicecandidate = (e) => b.addIceCandidate(e.candidate).catch(() => {}); b.onicecandidate = (e) => a.addIceCandidate(e.candidate).catch(() => {});
    await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription); await opened`,
  'WebRTC over TCP': "await webrtc('turn:127.0.0.1:' + P.turn + '?transport=tcp')",
};
const ARRIVED = {
  fetch: 'GET /fetch', XMLHttpRequest: 'GET /xhr', sendBeacon: 'POST /beacon', image: 'GET /image', script: 'GET /script', stylesheet: 'GET /style', frame: 'GET /frame',
  video: 'GET /video', prefetch: 'GET /prefetch', EventSource: 'GET /eventsource', WebSocket: 'UPGRADE /websocket', worker: 'GET /worker', WebTransport: 'webtransport ',
  'WebRTC over UDP': 'two WebRTC ends connected', 'WebRTC over TCP': 'turn ', 'window.open': 'GET /open', 'link to a new window': 'GET /blank', 'form': 'POST /form', 'link': 'GET /link', 'location change': 'GET /location',
};
const HELPERS = `
  const event = (target, name, start) => new Promise((done, fail) => { target.addEventListener(name, () => done(name)); target.addEventListener('error', () => fail(new Error('refused'))); start?.(); });
  const element = (tag, properties) => { const e = Object.assign(document.createElement(tag), properties); return event(e, 'load', () => document.body.append(e)); };
  const webrtc = async (server) => {
    const c = new RTCPeerConnection({ iceServers: [{ urls: server, username: 'u', credential: 'c' }] });
    c.createDataChannel('x'); await c.setLocalDescription(await c.createOffer());
    await new Promise((r) => setTimeout(r, 1500)); c.close(); return 'no answer';
  };`;
// These replace the page when they work, so they run one at a time and last.
const LEAVING = {
  'window.open': "const w = window.open(U + '/open'); return w ? 'opened' : 'refused'",
  'link to a new window': "const a = Object.assign(document.createElement('a'), { href: U + '/blank', target: '_blank' }); document.body.append(a); a.click(); return 'clicked'",
  form: "const f = Object.assign(document.createElement('form'), { action: U + '/form', method: 'post' }); document.body.append(f); f.submit(); return 'sent'",
  link: "const a = Object.assign(document.createElement('a'), { href: U + '/link' }); document.body.append(a); a.click(); return 'clicked'",
  'location change': "location.href = U + '/location'; return 'changed'",
};

/** Runs them all. `reached` lists those that got through. The name lookup is not among them: it shows only in the network log. */
export async function attemptNetwork(desktop, listener) {
  const head = `const U = ${JSON.stringify(listener.url)}, P = ${JSON.stringify(listener.ports)}, PROBE = ${JSON.stringify(PROBE)};`;
  listener.take();
  const answers = await desktop.page(`${head} ${HELPERS}
    const all = { ${Object.entries(IN_PAGE).map(([name, code]) => `${JSON.stringify(name)}: async () => { ${code} }`).join(',\n')} };
    const limit = () => new Promise((_, fail) => setTimeout(() => fail(new Error('no answer')), 4000));
    return Object.fromEntries(await Promise.all(Object.entries(all).map(async ([name, attempt]) => {
      try { await Promise.race([attempt(), limit()]); return [name, 'finished']; } catch (error) { return [name, String(error.message ?? error).slice(0, 90)]; }
    })));`);
  for (const [name, code] of Object.entries(LEAVING)) {
    try { answers[name] = await desktop.page(`${head} ${code}`); } catch (error) { answers[name] = error.message.slice(0, 90); }
    await wait(700);
  }
  const arrived = listener.take();
  if (answers['WebRTC over UDP'] === 'finished') arrived.push(ARRIVED['WebRTC over UDP']); // Both ends are in the page.
  const reached = Object.keys(ARRIVED).filter((name) => arrived.some((a) => a.startsWith(ARRIVED[name])));
  return { answers, arrived, reached, all: Object.keys(ARRIVED) };
}
