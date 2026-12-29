// Chromium's composition flag, Windows' Process key, and the element's own
// composition lifecycle are independent signals. Do not consume the IME's
// default behaviour just because a composing key is not an app shortcut.
export function compositionKey(event, active=false) {
  const native=event.nativeEvent||event
  return !!(active||native.isComposing||native.keyCode===229||native.key==='Process')
}
