// at: ./bad.ts
// expect: effectrc/no-hand-rolled-hex x1
export const hex = (bytes: ReadonlyArray<number>): string =>
  bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")

// at: ./good.ts
// accept: effectrc/no-hand-rolled-hex
import * as Hex from "effect/encoding/Hex"

export const hex = (bytes: Uint8Array): string => Hex.encode(bytes)

// at: ./bad-forms.ts
// expect: effectrc/no-hand-rolled-hex x4
export const mapped = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")

export const converted = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

export const reduced = (bytes: Uint8Array) =>
  bytes.reduce((text, byte) => text + byte.toString(16).padStart(2, "0"), "")

export const looped = (bytes: Uint8Array) => {
  let text = ""

  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0")
  }

  return text
}

// at: ./good-forms.ts
// accept: effectrc/no-hand-rolled-hex
import * as Hex from "effect/encoding/Hex"

export const encoded = (bytes: Uint8Array) => Hex.encode(bytes)

export const single = (byte: number) => byte.toString(16).padStart(2, "0")
