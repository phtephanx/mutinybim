// SPDX-License-Identifier: Apache-2.0
import { listeningLoop } from '../src/editor/architecture/response-audio'

// Drive Web Audio with a fixed clock. Each rendered loop has one short burst
// every second, making silence and a wrap independent of timer scheduling.
function installAudio() {
  const starts = jest.fn()
  const ramps = jest.fn()
  const clock = { currentTime: 0, state: 'running' }
  const samples = new Float32Array(24000)
  samples.fill(0.25, 0, 2400)
  const node = {
    connect() { return node },
    start: starts,
    gain: { value: 0, setValueAtTime: jest.fn(), linearRampToValueAtTime: ramps, cancelScheduledValues: jest.fn() },
  }
  const common = { createGain: () => node, createBufferSource: () => node }
  const audio = Object.assign(clock, common)
  const offline = {
    ...common,
    createConvolver: () => node,
    createBuffer: () => ({ getChannelData: () => new Float32Array(1) }),
    startRendering: async () => ({ length: samples.length, sampleRate: 24000, getChannelData: () => samples }),
  }
  Object.defineProperty(window, 'AudioContext', { configurable: true, value: jest.fn(() => audio) })
  Object.defineProperty(window, 'OfflineAudioContext', { configurable: true, value: jest.fn(() => offline) })
  return { clock, starts, ramps }
}

const wave = { samples: new Float32Array([1]), rateHz: 24000 }
const keys = ['AudioContext', 'OfflineAudioContext'] as const
const originals = keys.map((key) => Object.getOwnPropertyDescriptor(window, key))
afterEach(() => {
  keys.forEach((key, i) => {
    const descriptor = originals[i]
    if (descriptor) Object.defineProperty(window, key, descriptor)
    else Reflect.deleteProperty(window, key)
  })
})

it.each([0, 1] as const)('requires actual playback of both takes when starting on channel %i', async (first) => {
  const { clock, starts, ramps } = installAudio()
  const player = await listeningLoop(new AudioContext(), wave, wave, wave, first)
  if (!player) throw new Error('No listening loop')
  expect(starts.mock.calls.slice(-2)).toEqual([[0.025], [0.025]])
  player.switchTo(first === 0 ? 1 : 0)
  expect(ramps.mock.calls).toEqual([[first, 0.02], [1 - first, 0.02]])
  clock.currentTime = 0.2
  expect(player.playedBoth()).toBe(false) // switched before the first start
  player.switchTo(first)
  clock.currentTime = 0.21
  expect(player.playedBoth()).toBe(false) // crossfade
  clock.currentTime = 0.9
  expect(player.playedBoth()).toBe(false) // silent tail
  clock.currentTime = 1.05
  clock.state = 'suspended'
  expect(player.playedBoth()).toBe(false)
  clock.state = 'running'
  expect(player.playedBoth()).toBe(true)
})

it('counts sound before a switch even between progress polls and ignores a rapid reversal', async () => {
  const { clock } = installAudio()
  const player = await listeningLoop(new AudioContext(), wave, wave, wave, 0)
  if (!player) throw new Error('No listening loop')
  clock.currentTime = 0.05
  player.switchTo(1)
  clock.currentTime = 0.06
  player.switchTo(0)
  clock.currentTime = 0.09
  expect(player.playedBoth()).toBe(false)
  player.switchTo(1)
  clock.currentTime = 0.12
  expect(player.playedBoth()).toBe(true)
})
