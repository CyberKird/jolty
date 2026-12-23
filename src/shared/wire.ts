// Bytes on the phone's line. A call travels as JSON, where a Uint8Array becomes {"0":82,"1":73,...}: eleven times bigger, and no longer
// bytes on the other side (dictation from the phone was refused for that). They go as base64 and come out as bytes again.

/** main/remote-policy.ts turns it back */
export const BYTES = '$bytes'

/** The arguments of a call, ready for JSON. */
export function pack(args: unknown[]): unknown[] {
  return args.map((a) => {
    if (!(a instanceof Uint8Array)) return a
    let bin = ''
    // in pieces: a minute of sound is too many arguments for one call
    for (let i = 0; i < a.length; i += 0x8000) bin += String.fromCharCode(...a.subarray(i, i + 0x8000))
    return { [BYTES]: btoa(bin) }
  })
}
