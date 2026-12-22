/**
 * A large model can take a slow computer longer to take in than the page waits
 * for an answer. Giving up starts it over from its first byte, so with one
 * fixed wait the model never opened: the page connected again without end.
 */
import { connectionProblem, modelArriving, statusBadge } from '../src/editor/operator-messages'
import { ModelSession, STALE_CONNECTION_MS, STALE_CONNECTION_MAX_MS } from '../src/editor/model-session'

const LIVENESS_CHECK_MS = 5000

/** A session whose server's first answer arrives whole `takesMs` after each connection opens; null: never. */
function connecting(takesMs: number | null) {
  const sockets: Socket[] = []
  class Socket {
    static readonly OPEN = 1
    readyState = 1
    private readonly heard = new Map<string, (e: object) => void>()
    constructor() {
      sockets.push(this)
      setTimeout(() => this.emit('open'), 0)
      if (takesMs !== null) setTimeout(() => this.emit('message', { data: '{"type":"welcome"}' }), takesMs)
    }
    addEventListener(type: string, listener: (e: object) => void) { this.heard.set(type, listener) }
    emit(type: string, event: object = {}) { if (this.readyState === 1) this.heard.get(type)?.(event) }
    send() {}
    close() { this.readyState = 3 }
  }
  Object.assign(globalThis, { WebSocket: Socket })
  const received: string[] = []
  const session = Object.assign(Object.create(ModelSession.prototype), {
    disposed: false, halted: false, attempts: 0, status: 'connecting', reconnectMs: 500, silenceMs: STALE_CONNECTION_MS,
    askedSince: null, unanswered: [], socket: null, connectTimer: null, reconnectTimer: null,
    authority: { url: 'ws://127.0.0.1/sync', modelId: 'm-slow' }, getToken: async () => 'token', events: { onProblem: jest.fn() },
    client: {
      setToken: jest.fn(), closed: jest.fn(), publishPresence: jest.fn(), awaitingModel: false,
      receive(raw: string) {
        received.push(raw)
        this.awaitingModel = JSON.parse(raw).type === 'welcome_part'
      },
      // The client says hello as soon as the line opens, and waits for the answer.
      opened: () => { session.askedSince = Date.now() },
    },
  }) as { askedSince: number | null; openSocket(): Promise<void>; checkLiveness(): void }
  void session.openSocket()
  const timer = setInterval(() => session.checkLiveness(), LIVENESS_CHECK_MS)
  return { sockets, received, session, stop: () => clearInterval(timer) }
}

const realSocket = globalThis.WebSocket
beforeEach(() => {
  jest.useFakeTimers()
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
  Object.assign(globalThis, { WebSocket: realSocket })
})

it('opens a model that takes this computer a minute to take in, and keeps that connection', async () => {
  const { sockets, received, stop } = connecting(60_000)
  await jest.advanceTimersByTimeAsync(10 * 60_000)
  expect(received).toHaveLength(1)
  // 25 s was not enough, and starting over again and again would never be: the next connection waits longer.
  expect(sockets.map(s => s.readyState)).toEqual([3, 3, 1])
  stop()
})

it('still gives up on a line that is dead, and never waits longer than the most it may', async () => {
  const { sockets, stop } = connecting(null)
  await jest.advanceTimersByTimeAsync(STALE_CONNECTION_MS + 3 * LIVENESS_CHECK_MS)
  expect(sockets.length).toBeGreaterThanOrEqual(2)
  await jest.advanceTimersByTimeAsync(60 * 60_000)
  const before = sockets.length
  await jest.advanceTimersByTimeAsync(3 * STALE_CONNECTION_MAX_MS)
  expect(sockets.length - before).toBeGreaterThanOrEqual(2)
  stop()
})

it('is as quick as ever to notice a line that dies once the server has been heard', async () => {
  const { sockets, received, session, stop } = connecting(60_000)
  await jest.advanceTimersByTimeAsync(5 * 60_000)
  expect(received).toHaveLength(1)
  const open = sockets.length
  session.askedSince = Date.now()
  await jest.advanceTimersByTimeAsync(STALE_CONNECTION_MS + 3 * LIVENESS_CHECK_MS)
  expect(sockets.length).toBe(open + 1)
  stop()
})

it('keeps a connection whose answer came in while the page was busy drawing', async () => {
  const { sockets, received, session, stop } = connecting(60_000)
  // The page did nothing for 40 s. This check runs first; the answer is read right after it.
  await jest.advanceTimersByTimeAsync(0)
  session.askedSince = Date.now() - 40_000
  session.checkLiveness()
  sockets[0]!.emit('message', { data: '{"type":"welcome"}' })
  session.checkLiveness()
  expect(received).toHaveLength(1)
  expect(sockets.map(s => s.readyState)).toEqual([1])
  stop()
})

it('keeps a progressing welcome alive and reconnects when the last part never comes', async () => {
  const { sockets, session, stop } = connecting(null)
  await jest.advanceTimersByTimeAsync(0)
  for (let index = 0; index < 4; index++) {
    await jest.advanceTimersByTimeAsync(20_000)
    sockets[0]!.emit('message', { data: JSON.stringify({ type: 'welcome_part', index, count: 5, text: 'progress' }) })
  }
  expect(sockets).toHaveLength(1)
  expect(session.askedSince).not.toBeNull()
  await jest.advanceTimersByTimeAsync(STALE_CONNECTION_MS + 3 * LIVENESS_CHECK_MS)
  expect(sockets).toHaveLength(2)
  stop()
})

it('shows download progress and the connected wait without hiding pending edits', () => {
  const save = { pending: 0, retrying: 0, message: null }
  for (const status of ['connecting', 'catching_up'] as const) {
    expect(statusBadge(status, save, modelArriving(0.42))).toEqual({ label: 'Loading the model: 42%', tone: 'busy' })
    expect(statusBadge(status, save, connectionProblem('waiting'))).toEqual({ label: 'Still waiting for the model', tone: 'busy' })
    expect(statusBadge(status, { ...save, unconfirmed: true, message: 'Keep this tab open' }, modelArriving(0.42))).toEqual({ label: 'Keep this tab open', tone: 'warn' })
  }
  expect(statusBadge('catching_up', { ...save, pending: 1 }, modelArriving(0.42)).label).toContain('kept on this computer')
  expect(statusBadge('offline', save, modelArriving(0.42)).label).toContain('Reconnecting')
})
