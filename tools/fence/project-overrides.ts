// at: ./bad.ts
// expect: id-length
// expect: typescript/no-explicit-any
// expect: typescript/no-unsafe-assignment
// expect: typescript/no-unsafe-argument
// expect: typescript/no-unsafe-member-access
// expect: typescript/no-unsafe-call
// expect: typescript/unbound-method
// expect: effectrc/no-shape-in-symbol-names
// expect: effectrc/no-runtime-typeof
// expect: effectrc/no-instanceof
// expect: effectrc/no-unknown-returns
// expect: effectrc/no-unknown-parameters
// expect: effectrc/no-unsafe-dictionary-type
// expect: effectrc/no-object-parameters

export interface ProbeShape {
  readonly value: number
}

export const probeDictionary = (input: Record<string, unknown>, raw: unknown, target: object): unknown => {
  const x: any = input
  const assigned: string = x
  const member: unknown = x.missing
  x.callMissing()

  const takeString = (value: string): string => value
  takeString(x)

  if (typeof raw === "string") {
    return assigned
  }

  if (target instanceof Date) {
    return member
  }

  class Box {
    read(): number {
      return 1
    }
  }

  const box = new Box()
  const { read } = box

  return read
}
